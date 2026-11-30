import { addDays, daysBetween } from "@/lib/dates";
import type { ForecastItem } from "@/lib/forecast";
import { tidy } from "@/lib/insights";
import { INTEREST_TAX, roundCents, type InterestPayout } from "@/lib/money";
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

/** Your next pay period: from the next payday up to the day before the one after. */
export type PeriodBudget = {
  from: string;
  to: string;
  days: number;
  /** The next payday's pay, as Coming up shows it; null with no amount saved. */
  pay: number | null;
  /** Money out due in the period that isn't saving: bills, plans, installments, utang. */
  bills: number;
  /** Money into savings in the period: payday savings by id, and plans' set-asides. */
  savings: { id: string; amount: number }[];
};

/**
 * What your next pay period has to cover, from the forecast `items` and the
 * next two `paydays` (dates the payday falls on). Null with fewer than two.
 */
export function periodBudget(items: ForecastItem[], paydays: string[]): PeriodBudget | null {
  const [from, until] = paydays;
  if (!from || !until) return null;
  const inPeriod = items.filter(
    (i) => !i.transactionId && i.dueOn >= from && i.dueOn < until && i.flow === "out",
  );
  const pay = items.find((i) => i.kind === "payday" && (i.scheduledOn ?? i.dueOn) === from);
  const sum = (list: ForecastItem[]) => roundCents(list.reduce((a, i) => a + (i.amount ?? 0), 0));
  return {
    from,
    to: addDays(until, -1),
    days: daysBetween(from, until),
    pay: pay?.amount ?? null,
    bills: sum(inPeriod.filter((i) => i.setAsideTo === undefined)),
    savings: inPeriod
      .filter((i) => i.setAsideTo !== undefined)
      .map((i) => ({ id: i.id, amount: i.amount ?? 0 })),
  };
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
