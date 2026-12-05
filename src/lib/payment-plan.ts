import { addDays, daysBetween, weekdayOf } from "@/lib/dates";
import {
  itemEffect,
  monthlyDates,
  paymentItems,
  purchaseItems,
  type DayBalance,
  type ForecastItem,
  type Purchase,
} from "@/lib/forecast";
import { bnplFirstDue } from "@/lib/installments";
import { roundCents } from "@/lib/money";

// The payment plan: how much you can spend each day so every bill, loan and
// BNPL payment is paid on time and your wallets never drop under PLAN_FLOOR.
// Pong picks the amount, not you. BNPL has its own cap on each bill, held on
// the bill's due day. Pure, so the browser can use it too.

/** Always kept in your spending wallets. */
export const PLAN_FLOOR = 1000;
/** How far ahead the plan looks. */
export const PLAN_DAYS = 90;
/** Daily amounts are rounded down to this. */
const ROUND_TO = 10;
/** A gap with nothing to pay at least this long gets a "Breathe" line. */
export const BREATHE_DAYS = 5;

/**
 * How the plan is worked out. Workers keep PLAN_FLOOR and spread their money
 * over the whole plan. In student mode you keep less, and the daily amount
 * only has to last until your next allowance (`endsOn`, the first day it
 * doesn't cover): what comes after is for that allowance to pay. The plan's
 * balances still run the whole way, so later bills still show.
 */
export type PlanRules = { floor: number; endsOn: string | null };

export const WORKER_RULES: PlanRules = { floor: PLAN_FLOOR, endsOn: null };

/** How many days from `today` the daily amount has to last, within `days`. */
export function spendDays(rules: PlanRules, today: string, days: number): number {
  return rules.endsOn && rules.endsOn > today
    ? Math.min(days, daysBetween(today, rules.endsOn))
    : days;
}

/** One stretch of days with the same daily amount. `until` is the first day after it. */
export type PlanSegment = { from: string; until: string; perDay: number };

export type PaymentPlan = {
  /** Non-decreasing daily amounts, from today to the end of the plan. */
  segments: PlanSegment[];
  /** Today's amount. */
  perDay: number;
  /** End-of-day balance in your spending wallets, spending the plan's amount every day. */
  days: DayBalance[];
  /** The lowest day of the first stretch: what sets today's amount. */
  lowest: DayBalance;
  /** How much over today's amount you can go before the plan has to change. */
  cushion: number;
  /** Even spending nothing, a bill would take you under the floor. */
  short: boolean;
  /** What it always keeps in your wallets. */
  floor: number;
};

/**
 * Builds the plan from the money in your spending wallets at the start of
 * today. Each stretch gets the most you can spend a day without any day
 * ending under PLAN_FLOOR, counting every item by its date (late ones today);
 * the day that limits it ends the stretch, and the next one starts from
 * what's left. So the amount only goes up, after the tight days are past.
 */
export function buildPaymentPlan({
  start,
  items,
  today,
  days = PLAN_DAYS,
  rules = WORKER_RULES,
}: {
  /** Spending money at the start of today. */
  start: number;
  items: ForecastItem[];
  today: string;
  days?: number;
  rules?: PlanRules;
}): PaymentPlan {
  const change = dailyChanges(items, today, days);
  const { floor } = rules;
  // Student mode: nothing to spend after the next allowance, until it's logged.
  const spend = spendDays(rules, today, days);
  const segments: PlanSegment[] = [];
  let balance = start;
  let short = false;
  for (let s = 0; s < spend;) {
    let cum = 0;
    let best = Infinity;
    let end = s;
    for (let t = s; t < spend; t++) {
      cum += change[t];
      const most = (balance + cum - floor) / (t - s + 1);
      // The latest day with the lowest limit, so a stretch runs as long as it can.
      if (most <= best) {
        best = most;
        end = t;
      }
    }
    if (best < 0) short = true;
    const perDay = Math.max(0, Math.floor(best / ROUND_TO) * ROUND_TO);
    const last = segments.at(-1);
    if (last && last.perDay === perDay) last.until = addDays(today, end + 1);
    else segments.push({ from: addDays(today, s), until: addDays(today, end + 1), perDay });
    for (let t = s; t <= end; t++) balance = roundCents(balance + change[t] - perDay);
    s = end + 1;
  }

  const balances = endOfDay(start, change, segments, today, days);
  const firstEnd = daysBetween(today, segments[0].until);
  const lowest = balances
    .slice(0, firstEnd)
    .reduce((low, d) => (d.balance < low.balance ? d : low), balances[0]);
  return {
    segments,
    perDay: segments[0].perDay,
    days: balances,
    lowest,
    cushion: roundCents(Math.max(0, lowest.balance - floor)),
    short,
    floor,
  };
}

/** What each day's items do to your wallets, day 0 being today. */
function dailyChanges(items: ForecastItem[], today: string, days: number): number[] {
  const change = new Array<number>(days).fill(0);
  for (const item of items) {
    const effect = itemEffect(item);
    if (!effect) continue;
    const d = item.dueOn < today ? 0 : daysBetween(today, item.dueOn);
    if (d < days) change[d] += effect;
  }
  return change;
}

function endOfDay(
  start: number,
  change: number[],
  segments: PlanSegment[],
  today: string,
  days: number,
): DayBalance[] {
  const out: DayBalance[] = [];
  let balance = start;
  for (let d = 0; d < days; d++) {
    const date = addDays(today, d);
    const perDay = segments.find((s) => date >= s.from && date < s.until)?.perDay ?? 0;
    balance = roundCents(balance + change[d] - perDay);
    out.push({ date, balance });
  }
  return out;
}

/**
 * The first day you can pay `item` without any day before its due date
 * ending under the plan's floor, keeping its daily amounts. Today when it's
 * safe now (or already due); its own due date when no earlier day is.
 */
export function earliestToPay(item: ForecastItem, plan: PaymentPlan, today: string): string {
  if (item.flow !== "out" || item.amount === null || item.transactionId || item.dueOn <= today)
    return today;
  const due = daysBetween(today, item.dueOn);
  let low = Infinity;
  let earliest = item.dueOn;
  // Paying on day p lowers every day from p until the due date.
  for (let p = Math.min(due, plan.days.length) - 1; p >= 0; p--) {
    low = Math.min(low, plan.days[p].balance);
    if (low - item.amount < plan.floor) break;
    earliest = plan.days[p].date;
  }
  return earliest;
}

/** One item on the plan, with what's in your spending wallets right after it. */
export type PlanRow = { item: ForecastItem; date: string; balanceAfter: number };

/**
 * Every item that moves money within the plan, by date (late ones today),
 * each with your wallets right after it: the day before's end-of-day balance
 * on the plan (this morning's for today), plus that day's items so far. The
 * day's spending comes off at the end of the day, so the last row of a day
 * is the day's balance before spending. Paydays with no amount stay in, at 0.
 */
export function planRows(
  plan: PaymentPlan,
  start: number,
  items: ForecastItem[],
  today: string,
): PlanRow[] {
  const index = new Map(plan.days.map((d, i) => [d.date, i]));
  const rows: PlanRow[] = [];
  let date = "";
  let running = start;
  const events = items
    .map((item) => ({
      item,
      date: item.dueOn < today ? today : item.dueOn,
      change: itemEffect(item),
    }))
    .filter(
      (e) =>
        index.has(e.date) &&
        (e.change !== 0 || (e.item.kind === "payday" && e.item.amount === null)),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const e of events) {
    if (e.date !== date) {
      date = e.date;
      const i = index.get(date)!;
      running = i === 0 ? start : plan.days[i - 1].balance;
    }
    running = roundCents(running + e.change);
    rows.push({ item: e.item, date: e.date, balanceAfter: running });
  }
  return rows;
}

/** The stretch after today's, when the amount goes up. */
export function nextSegment(plan: PaymentPlan): PlanSegment | null {
  return plan.segments[1] ?? null;
}

/**
 * Tomorrow's amount once today is over: today's items done, and the cash you
 * actually spent today taken out instead of today's amount. BNPL bought
 * today isn't cash: its bill is in `items`, so it's held back from then on.
 */
export function tomorrowsAmount({
  start,
  items,
  today,
  cashSpentToday,
  days = PLAN_DAYS,
  rules = WORKER_RULES,
}: {
  start: number;
  /** Every item, including the bills for what you put on BNPL today. */
  items: ForecastItem[];
  today: string;
  cashSpentToday: number;
  days?: number;
  rules?: PlanRules;
}): number {
  const todays = items.filter((i) => i.dueOn <= today).reduce((sum, i) => sum + itemEffect(i), 0);
  return buildPaymentPlan({
    start: roundCents(start + todays - cashSpentToday),
    items: items.filter((i) => i.dueOn > today),
    today: addDays(today, 1),
    days: days - 1,
    rules,
  }).perDay;
}

// ── BNPL caps ───────────────────────────────────────────────────────────

/** BNPL gets at most this share of what you can spend each day; cash gets the rest. */
export const BNPL_SHARE = 0.2;

/** A BNPL line with a due day, and what you've put on it since its current bill started. */
export type CapLine = {
  id: string;
  name: string;
  dueDay: number;
  cutoffDay: number | null;
  /** Limit minus what you owe; null without a limit. */
  creditLeft: number | null;
  /** Your own purchases on it since the start of the bill today's buys land on. */
  used: number;
  /** What you usually put on it a day: your own purchases over the USUAL_DAYS before today, ÷ USUAL_DAYS. */
  usualPerDay: number;
};

/** How far back "what you usually put on BNPL" looks. */
export const USUAL_DAYS = 90;

/** The days whose purchases land on one bill. `until` is the first day after them. */
export type BillCycle = { lineId: string; due: string; from: string; until: string; days: number };

/** Each bill a line has from the one today's buys land on, while it's due within `days`. */
export function billCycles(
  line: Pick<CapLine, "id" | "dueDay" | "cutoffDay">,
  today: string,
  days = PLAN_DAYS,
): BillCycle[] {
  const end = addDays(today, days);
  const byDue = new Map<string, BillCycle>();
  // A cycle is a month at most, so 40 days back finds the start of today's.
  for (let d = -40; d < days; d++) {
    const date = addDays(today, d);
    const due = bnplFirstDue(date, line.dueDay, line.cutoffDay);
    const cycle = byDue.get(due);
    if (cycle) {
      cycle.until = addDays(date, 1);
      cycle.days += 1;
    } else byDue.set(due, { lineId: line.id, due, from: date, until: addDays(date, 1), days: 1 });
  }
  return [...byDue.values()].filter((c) => c.until > today && c.due < end);
}

/** The cap on new purchases for one bill. */
export type BillCap = BillCycle & {
  name: string;
  /** The most you can put on it for this bill. */
  cap: number;
  /** Already on it (today's bill only). */
  used: number;
  /** What's left, within the line's credit left. */
  left: number;
  /** Held back for it on the bill day: what you usually buy in the days still to come, within `left`. */
  hold: number;
};

export type CappedPlan = {
  plan: PaymentPlan;
  /** Each line's cap per day of a bill cycle. */
  perDay: number;
  /** Every bill's cap, soonest first. */
  caps: BillCap[];
  /** The caps still open, held on their bill days. */
  held: ForecastItem[];
};

/**
 * The plan with room for BNPL: each line may add up to `perDay` for every
 * day of a bill cycle (its cap). Pong picks `perDay` so all the lines
 * together get at most BNPL_SHARE of what you can spend each day, cash the
 * rest. Only what you usually put on a line is held on the bill's due day,
 * for the days of the cycle still to come: a line you don't use holds
 * nothing, and buying more than usual puts its own bill in the plan anyway.
 */
export function cappedPlan({
  start,
  items,
  today,
  lines,
  rules = WORKER_RULES,
}: {
  start: number;
  items: ForecastItem[];
  today: string;
  lines: CapLine[];
  rules?: PlanRules;
}): CappedPlan {
  const cycles = lines.flatMap((line) => billCycles(line, today).map((c) => ({ line, c })));
  const build = (rate: number) => {
    const caps: BillCap[] = cycles.map(({ line, c }) => {
      const cap = rate * c.days;
      const used = c.from <= today ? line.used : 0;
      const left = roundCents(Math.max(0, Math.min(cap - used, line.creditLeft ?? Infinity)));
      const daysToCome = c.from <= today ? daysBetween(today, c.until) : c.days;
      const hold = roundCents(Math.min(left, line.usualPerDay * daysToCome));
      return { ...c, name: line.name, cap, used, left, hold };
    });
    const held: ForecastItem[] = caps
      .filter((c) => c.hold > 0)
      .map((c) => ({
        key: `cap|${c.lineId}|${c.due}`,
        kind: "planned",
        flow: "out",
        id: `cap-${c.lineId}-${c.due}`,
        name: `${c.name} · new buys`,
        amount: c.hold,
        dueOn: c.due,
        accountId: null,
        category: null,
        estimate: true,
        transactionId: null,
        lenderId: c.lineId,
      }));
    return {
      plan: buildPaymentPlan({ start, items: [...items, ...held], today, rules }),
      caps,
      held,
    };
  };
  const fits = (rate: number) => {
    const { plan } = build(rate);
    return !plan.short && lines.length * rate <= (BNPL_SHARE / (1 - BNPL_SHARE)) * plan.perDay;
  };
  let lo = 0;
  if (cycles.length && fits(1)) {
    let hi = 2;
    while (fits(hi) && hi < 100000) hi *= 2;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
  }
  return { ...build(lo), perDay: lo };
}

export type PlanToday = {
  plan: PaymentPlan;
  /** Spending money at the start of today. */
  start: number;
  /** Cash spent today. BNPL comes out of its caps, not this. */
  cash: number;
  /** Today's amount minus the cash you spent. Below 0 when you went over. */
  left: number;
  /** Past the cushion: tomorrow's lower amount. Null while the plan still holds. */
  tomorrow: number | null;
  /** BNPL caps per bill, and each line's cap per day. */
  caps: BillCap[];
  capPerDay: number;
  /** The open caps, held on their bill days. */
  held: ForecastItem[];
  /** This week's pool: what Home shows. */
  week: WeekPlan;
};

/**
 * Today on the plan. The plan starts from this morning, before today's cash
 * spending. BNPL doesn't come out of today's amount: each line has a cap per
 * bill, held on its due day, and what you buy fills it.
 */
export function planToday({
  inWallets,
  cash,
  items,
  today,
  lines = [],
  spentThisWeek = 0,
  rules = WORKER_RULES,
}: {
  /** Spending money in your wallets right now. */
  inWallets: number;
  cash: number;
  items: ForecastItem[];
  today: string;
  lines?: CapLine[];
  /** Day-to-day cash spent this week before today (getCashSpent from Monday to yesterday). */
  spentThisWeek?: number;
  /** Worker or student mode: from getPlanInputs. */
  rules?: PlanRules;
}): PlanToday {
  const start = roundCents(inWallets + cash);
  const { plan, caps, held, perDay } = cappedPlan({ start, items, today, lines, rules });
  const left = roundCents(plan.perDay - cash);
  const tomorrow =
    -left > plan.cushion
      ? tomorrowsAmount({ start, items: [...items, ...held], today, cashSpentToday: cash, rules })
      : null;
  const week = weekPlan({
    plan,
    start,
    items,
    today,
    held,
    cash,
    spentBefore: spentThisWeek,
    rules,
  });
  return { plan, start, cash, left, tomorrow, caps, capPerDay: perDay, held, week };
}

// ── This week ───────────────────────────────────────────────────────────

/** Monday of the week `date` is in. Weeks run Monday to Sunday. */
export function weekStartOf(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

/** What the plan lets you spend over [from, until): its daily amounts added up. */
export function planSpend(plan: PaymentPlan, from: string, until: string): number {
  let sum = 0;
  for (const s of plan.segments) {
    const a = s.from > from ? s.from : from;
    const b = s.until < until ? s.until : until;
    if (b > a) sum += s.perDay * daysBetween(a, b);
  }
  return sum;
}

/**
 * The least you'd have above the floor at the end of any day the daily
 * amount has to last, spending nothing.
 */
function headroom(start: number, items: ForecastItem[], today: string, rules: PlanRules): number {
  const change = dailyChanges(items, today, spendDays(rules, today, PLAN_DAYS));
  let balance = start;
  let low = Infinity;
  for (const c of change) {
    balance += c;
    low = Math.min(low, balance);
  }
  return roundCents(low - rules.floor);
}

export type WeekPlan = {
  /** Monday, and the Monday after (the first day not in it). */
  from: string;
  until: string;
  /** What the week gets: the plan's daily amounts for every day of it, as if nothing was spent yet. */
  pool: number;
  /** The week's daily amount, when every day of it gets the same one (no payday mid-week). */
  budgetPerDay: number | null;
  /** Day-to-day cash spent this week, today included. */
  spent: number;
  /** Not in the pool after all: bills ahead need it. 0 most weeks. */
  heldForBills: number;
  /** pool − spent − heldForBills. Below 0 when you went over. */
  left: number;
  /** Days left in the week, today included. */
  daysLeft: number;
  /** What's left, spread over the days left. */
  pace: number;
  /** This morning's pace, before today's spending (for the widget, which takes today's off itself). */
  morningPace: number;
};

/**
 * This week's pool. Spending moves between the days of a week: go over one
 * day and the rest of the week has less; spend less and it's still there
 * later in the week. The plan is worked out from Monday, as if this week's
 * day-to-day spending hadn't happened (so going over comes out of this week,
 * not spread over the months ahead), each day of the week gets its daily
 * amount, and what you spent comes off. Spend the pace and the pool stays
 * the same all week. It never goes past what you could spend this week and
 * still pay every bill and BNPL hold on time, spending nothing after it: the
 * rest of the plan just gets a little less a day.
 */
export function weekPlan({
  plan,
  start,
  items,
  today,
  held,
  cash,
  spentBefore,
  rules = WORKER_RULES,
}: {
  /** The plan from this morning's real balance. */
  plan: PaymentPlan;
  start: number;
  items: ForecastItem[];
  today: string;
  /** The BNPL caps held on their bill days. */
  held: ForecastItem[];
  /** Day-to-day cash spent today. */
  cash: number;
  /** …and this week before today. */
  spentBefore: number;
  rules?: PlanRules;
}): WeekPlan {
  const from = weekStartOf(today);
  // Student mode: the week stops at the next allowance, which starts a new pool.
  const monday = addDays(from, 7);
  const until =
    rules.endsOn && rules.endsOn > today && rules.endsOn < monday ? rules.endsOn : monday;
  const daysLeft = daysBetween(today, until);
  const before = Math.max(0, spentBefore);
  // Planned from today instead, the days already past would get today's
  // amount on top of a plan that already spreads their money over the days
  // ahead: counted twice, so the pool grew mid-week before a tight day.
  // Logged items are already in the balance and late ones land today, so
  // nothing moves the balance between Monday and today but spending.
  const unspent =
    from === today
      ? plan
      : buildPaymentPlan({
          start: roundCents(start + before),
          items: [...items, ...held].map((i) => (i.dueOn < today ? { ...i, dueOn: today } : i)),
          today: from,
          rules,
        });
  const pool = roundCents(planSpend(unspent, from, until));
  const amounts = new Set(
    unspent.segments.filter((s) => s.from < until && s.until > from).map((s) => s.perDay),
  );
  const budgetPerDay = amounts.size === 1 ? [...amounts][0] : null;
  const spent = roundCents(before + cash);
  // The most the rest of the week can take from this morning on with every bill still
  // paid: the least you'd have over the floor on any day ahead, spending nothing.
  const most = roundCents(Math.max(0, headroom(start, [...items, ...held], today, rules)));
  const heldForBills = roundCents(Math.max(0, pool - before - most));
  const left = roundCents(pool - spent - heldForBills);
  const spread = (amount: number) =>
    Math.max(0, Math.floor(amount / daysLeft / ROUND_TO) * ROUND_TO);
  return {
    from,
    until,
    pool,
    budgetPerDay,
    spent,
    heldForBills,
    left,
    daysLeft,
    pace: spread(left),
    morningPace: spread(left + cash),
  };
}

/** A line's BNPL bill: Pay only on its due day, never early. */
export function isBnplBill(item: ForecastItem, creditLineIds: Set<string>): boolean {
  return item.flow === "out" && Boolean(item.lenderId && creditLineIds.has(item.lenderId));
}

/** Days with something to pay or receive, with the gaps between them long enough to breathe. */
export function breathers(
  dates: string[],
  today: string,
): { after: string | null; from: string; until: string; days: number }[] {
  const sorted = [...new Set(dates)].sort();
  const out: { after: string | null; from: string; until: string; days: number }[] = [];
  let prev: string | null = null;
  for (const date of sorted) {
    const from: string = prev ? addDays(prev, 1) : today;
    const gap = daysBetween(from, date);
    if (gap >= BREATHE_DAYS) out.push({ after: prev, from, until: date, days: gap });
    prev = date;
  }
  return out;
}

// ── Can I afford this? ──────────────────────────────────────────────────

/** "Comfortable" while a purchase cuts no day's amount by more than this share. */
const COMFORTABLE_DROP = 0.1;

/** End-of-day balances, and the lowest of them. */
export type BalanceLine = { days: DayBalance[]; lowest: DayBalance };

export type Verdict = {
  tone: "comfortable" | "tight" | "wait" | "no";
  title: string;
  /** Spending today's plan every day, without the purchase. */
  before: BalanceLine;
  /** The same spending with the purchase too: where it would leave you if nothing changed. */
  after: BalanceLine;
  /** Today's amount on the plan now, and once the purchase is in it. */
  perDayBefore: number;
  perDayAfter: number;
  /** The day the purchase cuts the daily amount the most (by share), from that day's stretch on. Null: no cut. */
  biggestCut: { from: string; before: number; after: number } | null;
  /** Even without the purchase, the plan can't keep its floor. */
  alreadyShort: boolean;
  /** What the plan always keeps in your wallets. */
  floor: number;
  /** For "wait": the payday that makes it work. */
  waitUntil?: string;
};

/** Each day's amount on the plan, day 0 being today. */
function dailyAmounts(plan: PaymentPlan, today: string, days: number): number[] {
  return Array.from({ length: days }, (_, d) => {
    const date = addDays(today, d);
    return plan.segments.find((s) => date >= s.from && date < s.until)?.perDay ?? 0;
  });
}

/**
 * Tests a purchase against the payment plan, the same one Home uses: your
 * daily spending counts, and the floor stays in your wallets (in student
 * mode, a purchase after your next allowance has to fit what you have now). It doesn't fit
 * when it would leave a day with nothing to spend that had something, or take
 * the plan under the floor; it's comfortable when no day's amount drops by
 * more than COMFORTABLE_DROP.
 */
export function affordVerdict({
  start,
  items,
  purchase,
  today,
  nextPayday,
  payments,
  rules = WORKER_RULES,
}: {
  start: number;
  items: ForecastItem[];
  purchase: Purchase;
  today: string;
  /** In student mode, the next allowance. */
  nextPayday: string | null;
  /** Paid on a card or BNPL: its bills, fees included, instead of the purchase's own dates. */
  payments?: { dueOn: string; amount: number }[];
  rules?: PlanRules;
}): Verdict {
  const last = payments?.length
    ? payments[payments.length - 1].dueOn
    : monthlyDates(purchase.first, purchase.months).at(-1)!;
  const days = Math.min(400, Math.max(60, daysBetween(today, last) + 31));
  // Student mode: the plan lasts until the allowance, or, for a purchase paid
  // after it, until its last payment, out of the money you have now.
  const window: PlanRules = {
    ...rules,
    endsOn: rules.endsOn && last >= rules.endsOn ? addDays(last, 1) : rules.endsOn,
  };
  const plan = (extra: ForecastItem[], r = window) =>
    buildPaymentPlan({ start, items: [...items, ...extra], today, days, rules: r });
  const now = plan([]);
  const amounts = dailyAmounts(now, today, days);
  const bought = payments?.length ? paymentItems(purchase.name, payments) : purchaseItems(purchase);
  const withIt = plan(bought);

  // The day it cuts the most, by share of that day's amount.
  const cutOf = (p: PaymentPlan, before = amounts) => {
    const after = dailyAmounts(p, today, days);
    let worst: { d: number; share: number } | null = null;
    for (let d = 0; d < days; d++) {
      if (after[d] >= before[d]) continue;
      const share = (before[d] - after[d]) / before[d];
      if (!worst || share > worst.share) worst = { d, share };
    }
    return { after, worst };
  };
  const fits = (p: PaymentPlan, base = now) =>
    (base.short || !p.short) &&
    cutOf(p, base === now ? amounts : dailyAmounts(base, today, days)).worst?.share !== 1;

  // Both lines spend today's plan, so the gap between them is the purchase.
  const line = (extra: ForecastItem[]): BalanceLine => {
    const change = dailyChanges([...items, ...extra], today, days);
    const balances = endOfDay(start, change, now.segments, today, days);
    return {
      days: balances,
      lowest: balances.reduce((low, d) => (d.balance < low.balance ? d : low)),
    };
  };
  const { after, worst } = cutOf(withIt);
  const base = {
    before: line([]),
    after: line(bought),
    perDayBefore: now.perDay,
    perDayAfter: withIt.perDay,
    biggestCut: worst
      ? { from: addDays(today, worst.d), before: amounts[worst.d], after: after[worst.d] }
      : null,
    alreadyShort: now.short,
    floor: rules.floor,
  };

  if (fits(withIt)) {
    const comfortable = !worst || worst.share <= COMFORTABLE_DROP;
    return {
      ...base,
      tone: comfortable ? "comfortable" : "tight",
      title: comfortable ? "Yes, comfortably" : "Yes, but tight",
    };
  }
  // Moved to payday. In student mode the allowance pays for it, so the plan stops there.
  if (
    nextPayday &&
    purchase.first < nextPayday &&
    fits(
      plan(purchaseItems({ ...purchase, first: nextPayday }), rules),
      window.endsOn === rules.endsOn ? now : plan([], rules),
    )
  ) {
    return {
      ...base,
      tone: "wait",
      title: nextPayday === rules.endsOn ? "Wait until allowance" : "Wait until payday",
      waitUntil: nextPayday,
    };
  }
  return { ...base, tone: "no", title: "No, it doesn't fit your plan" };
}
