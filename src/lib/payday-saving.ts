import { addDays } from "@/lib/dates";
import type { ForecastItem } from "@/lib/forecast";
import { tidy } from "@/lib/insights";
import { INTEREST_TAX, roundCents, type InterestPayout } from "@/lib/money";
import { buildPaymentPlan } from "@/lib/payment-plan";
import type { Schedule } from "@/lib/schedule";

// Pay yourself first (migration 0032): a set amount into a savings wallet on
// every payday. Helps you pick where: what a year of it would earn in each.

/** About how many paydays a year a schedule has. */
export function paydaysPerYear(s: Pick<Schedule, "frequency" | "weeks" | "weekdays">): number {
  switch (s.frequency) {
    case "twice_monthly":
      return 24;
    case "monthly":
      return 12;
    case "weekly":
      // Only some weeks of the month: about that many a month.
      return s.weeks?.length ? s.weeks.length * 12 : 52;
    case "daily":
      return (s.weekdays?.length ?? 7) * 52;
  }
}

/**
 * The interest, after tax, that `amount` saved on every payday for a year
 * would earn in a wallet: the deposits spread evenly over 365 days, interest
 * worked out daily and added daily or on each month's end, as the wallet
 * does. Null when it earns none (no rate, or a time deposit that only pays
 * at maturity).
 */
export function yearlyInterestOn(
  wallet: { interestRate: number | null; interestPayout: InterestPayout },
  amount: number,
  perYear: number,
): number | null {
  if (!wallet.interestRate || wallet.interestPayout === "maturity") return null;
  const daily = (wallet.interestRate / 100 / 365) * (1 - INTEREST_TAX);
  const every = 365 / perYear;
  let balance = 0;
  let pending = 0;
  let earned = 0;
  let next = 0;
  for (let day = 0; day < 365; day += 1) {
    while (next < perYear && next * every <= day) {
      balance += amount;
      next += 1;
    }
    const interest = balance * daily;
    earned += interest;
    if (wallet.interestPayout === "daily") balance += interest;
    else {
      pending += interest;
      // Added on the 1st: about every 30 days.
      if ((day + 1) % 30 === 0) {
        balance += pending;
        pending = 0;
      }
    }
  }
  return roundCents(earned);
}

/** The wallets to pick from, the one this saving would earn most in first. */
export function byEarnings<
  T extends { id: string; interestRate: number | null; interestPayout: InterestPayout },
>(wallets: T[], amount: number, perYear: number): { wallet: T; perYear: number | null }[] {
  return wallets
    .map((wallet) => ({ wallet, perYear: yearlyInterestOn(wallet, amount || 1000, perYear) }))
    .sort((a, b) => (b.perYear ?? -1) - (a.perYear ?? -1));
}

/** How far ahead "you can spare" looks: a couple of months of paydays. */
export const SPARE_DAYS = 60;

/**
 * Your forecast with this payday saving at `amount` on each of `paydays`,
 * in place of what it's saved as now (`savingId`, when editing one).
 */
export function withSaving(
  items: ForecastItem[],
  paydays: string[],
  amount: number,
  savingId: string | null,
): ForecastItem[] {
  const others = items.filter(
    (i) => !(savingId && i.id === savingId && i.key.startsWith("saving|")),
  );
  if (!(amount > 0)) return others;
  return [
    ...others,
    ...paydays.map((dueOn): ForecastItem => ({
      key: `saving|new|${dueOn}`,
      kind: "bill",
      flow: "out",
      id: "new",
      name: "Saving",
      amount,
      dueOn,
      accountId: null,
      category: null,
      estimate: false,
      transactionId: null,
      setAsideTo: null,
    })),
  ];
}

/**
 * Your daily spending money with this saving, as Home works it out
 * (buildPaymentPlan): from what's in your spending wallets now, every bill,
 * payment and payday ahead, and your other savings. `perDay` is from your
 * next payday on, when a saving starts coming out (the plan's amounts only
 * go up, so that's the lowest from then); `now` is today's.
 */
export function dailyWithSaving({
  start,
  items,
  today,
  paydays,
  amount,
  savingId,
}: {
  start: number;
  items: ForecastItem[];
  today: string;
  paydays: string[];
  amount: number;
  savingId: string | null;
}): { perDay: number; now: number; from: string; short: boolean } {
  const plan = buildPaymentPlan({
    start,
    items: withSaving(items, paydays, amount, savingId),
    today,
    days: SPARE_DAYS,
  });
  const from = paydays[0] ?? today;
  const after = plan.segments.find((s) => from >= s.from && from < s.until) ?? plan.segments.at(-1);
  return {
    perDay: Math.max(0, Math.floor(after?.perDay ?? plan.perDay)),
    now: Math.max(0, Math.floor(plan.perDay)),
    from,
    short: plan.short,
  };
}

/**
 * The most you can save every payday from what you really have: the largest
 * amount, in ₱50 steps, that leaves what you usually spend a day from your
 * next payday on, without cutting what you have to spend until then. 0 when
 * even saving nothing doesn't leave that.
 */
export function spareEachPayday(args: {
  start: number;
  items: ForecastItem[];
  today: string;
  paydays: string[];
  usualPerDay: number;
  savingId: string | null;
}): number {
  if (!args.paydays.length) return 0;
  const none = dailyWithSaving({ ...args, amount: 0 });
  const fits = (amount: number) => {
    const d = dailyWithSaving({ ...args, amount });
    return !d.short && d.now >= none.now && d.perDay >= args.usualPerDay;
  };
  if (!fits(0)) return 0;
  let lo = 0;
  let hi = Math.ceil(Math.max(args.start, 0) / 50) + 4000;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid * 50)) lo = mid;
    else hi = mid - 1;
  }
  return lo * 50;
}

/**
 * What to save each payday to reach a savings wallet's goal by its date:
 * what's left, over the paydays until then, rounded up to ₱50. Future
 * interest isn't counted, so it errs on the safe side. Null with no goal
 * date ahead, no payday before it, or the goal reached.
 */
export function goalPerPayday(
  wallet: { balance: number; goalAmount: number | null; goalDate: string | null },
  paydaysUntilGoal: number,
  today: string,
): number | null {
  if (!wallet.goalAmount || !wallet.goalDate || wallet.goalDate < today) return null;
  const left = wallet.goalAmount - wallet.balance;
  if (left <= 0 || paydaysUntilGoal < 1) return null;
  return tidy(left / paydaysUntilGoal);
}
