import { isBudgetable, isNeed } from "@/lib/budget-plan";
import { addDays, daysBetween, formatShortDay } from "@/lib/dates";
import { isOwed, type ForecastItem } from "@/lib/forecast";
import { formatPeso, roundCents } from "@/lib/money";
import {
  cappedPlan,
  dailyChanges,
  PLAN_DAYS,
  spendDays,
  type CapLine,
  type PlanRules,
} from "@/lib/payment-plan";

// Fix it: when bills ahead need more than you have, how much you're short, by
// when, and what would cover it. Each fix is tried on the same forecast Safe
// to spend uses, so you see what it does before you pick it. Never borrowing
// and never paying a bill late: those only move the problem. Pure, so it's
// easy to test.

/** Fixes shown at once. */
export const MAX_FIXES = 3;

export type Shortfall = {
  /** What you need by then to pay everything and still keep the floor. */
  amount: number;
  /** The worst day: have `amount` more by then and you're covered. */
  by: string;
  /** The first day you'd be under the floor. */
  starts: string;
  /** The first day after it you'd be back over; null when you aren't, as far as the plan looks. */
  ends: string | null;
  /** The biggest payment due when it starts. */
  cause: ForecastItem;
  /** What you'd have on the worst day, spending nothing. Below 0: a bill can't be paid. */
  lowest: number;
  /** What Pong always keeps in your wallets. */
  floor: number;
};

type Money = {
  /** Spending money in your wallets now. */
  start: number;
  items: ForecastItem[];
  today: string;
  rules: PlanRules;
};

/** What you'd have at the end of each day the plan covers, spending nothing. */
function balances({ start, items, today, rules }: Money): number[] {
  let balance = start;
  return dailyChanges(items, today, spendDays(rules, today, PLAN_DAYS)).map(
    (change) => (balance = roundCents(balance + change)),
  );
}

/**
 * The first stretch of days that bills take you under the floor, even
 * spending nothing. Null when every bill is covered, or when you're low with
 * nothing due: there's no bill to cover then, only a payday to wait for.
 */
export function findShortfall(money: Money): Shortfall | null {
  const { items, today, rules } = money;
  const days = balances(money);
  const owed = items.filter((i) => isOwed(i) && i.amount);
  const dayOf = (i: ForecastItem) => (i.dueOn < today ? 0 : daysBetween(today, i.dueOn));

  for (let from = 0; from < days.length; from++) {
    if (days[from] >= rules.floor) continue;
    let to = from;
    let worst = from;
    while (to < days.length && days[to] < rules.floor) {
      if (days[to] < days[worst]) worst = to;
      to++;
    }
    const due = owed.filter((i) => dayOf(i) >= from && dayOf(i) <= worst);
    if (due.length) {
      const first = Math.min(...due.map(dayOf));
      return {
        amount: roundCents(rules.floor - days[worst]),
        by: addDays(today, worst),
        starts: addDays(today, from),
        ends: to < days.length ? addDays(today, to) : null,
        cause: due.filter((i) => dayOf(i) === first).sort((a, b) => b.amount! - a.amount!)[0],
        lowest: days[worst],
        floor: rules.floor,
      };
    }
    from = to;
  }
  return null;
}

/** Someone who owes you, and what they could pay you back. */
export type Pautang = { id: string; name: string; amount: number; dueOn: string | null };

/**
 * What each person could pay back now. A loan or purchase in your name that
 * they pay (Tita Flora's MariLoan) is in their balance too, but they pay it
 * month by month, so it isn't money to ask for.
 */
export function pautangToAsk(
  people: { id: string; name: string; balance: number; dueOn: string | null }[],
  plans: {
    personId: string | null;
    payments: { principalPart: number; transactionId: string | null }[];
  }[],
): Pautang[] {
  return people
    .map((p) => {
      const monthly = plans
        .filter((plan) => plan.personId === p.id)
        .flatMap((plan) => plan.payments)
        .filter((x) => !x.transactionId)
        .reduce((sum, x) => sum + x.principalPart, 0);
      return { id: p.id, name: p.name, amount: roundCents(p.balance - monthly), dueOn: p.dueOn };
    })
    .filter((p) => p.amount >= 1);
}

export type Fix = {
  key: string;
  /** move: a planned purchase to a later payday. skip: one payday saving. ask: pautang. */
  kind: "move" | "skip" | "ask";
  /** The planned expense, payday saving or person. */
  id: string;
  name: string;
  amount: number;
  /** When it's planned, saved or promised now. */
  dueOn: string | null;
  /** move: the payday it moves to. ask: the day you need it by. */
  to: string | null;
  /** Still short in these days after it. 0: they're covered. */
  left: number;
  /** Covers these days, but bills later on would still be short. */
  next: { amount: number; by: string } | null;
  /** What you could spend a day after it, and until when (null: as far as the plan looks). */
  perDay: number;
  until: string | null;
};

/**
 * A card or BNPL bill saved as a planned expense: "Shoes · SPayLater (2 of
 * 3)", from Can I afford this? or the wishlist. Its due day is the lender's.
 */
function isCardBill(item: ForecastItem, lineNames: string[]): boolean {
  if (item.lenderId) return true;
  const at = item.name.lastIndexOf(" · ");
  if (at < 0) return false;
  // A long name is cut to fit, so the line's may be too.
  const tail = item.name.slice(at + 3).replace(/ \(\d+ of \d+\)$/, "");
  return lineNames.some((name) => name.startsWith(tail));
}

/** A planned purchase you can put off: not a card's bill, savings, or tax the payroll calculator set. */
function canMove(item: ForecastItem, lineNames: string[]): boolean {
  return (
    item.kind === "planned" &&
    isOwed(item) &&
    Boolean(item.amount) &&
    item.setAsideTo === undefined &&
    !item.fromPayroll &&
    !isCardBill(item, lineNames)
  );
}

const isWant = (category: string | null) =>
  category !== null && isBudgetable(category) && !isNeed(category);

/**
 * Up to MAX_FIXES ways out of `shortfall`, one change each. Ones that leave
 * every bill ahead covered come first, then ones that cover it but not a
 * later shortfall. In each: putting off a want, then skipping a payday saving,
 * then asking for pautang (it depends on someone else), then putting off a
 * need; the smallest change first in each. Then the ones that only help, the
 * least left over first. Any that does nothing is left out.
 */
export function shortfallFixes({
  shortfall,
  start,
  items,
  today,
  rules,
  lines,
  lineNames,
  pautang,
  canSkip,
}: Money & {
  shortfall: Shortfall;
  /** BNPL lines, held on their bill days as Home does. */
  lines: CapLine[];
  /** Every card and BNPL line's name. */
  lineNames: string[];
  pautang: Pautang[];
  /** Skipping needs migration 0036. */
  canSkip: boolean;
}): Fix[] {
  const from = daysBetween(today, shortfall.starts);
  const to = shortfall.ends ? daysBetween(today, shortfall.ends) : Infinity;
  /** The most you'd still be under the floor in those days. */
  const leftWith = (changed: ForecastItem[]) =>
    balances({ start, items: changed, today, rules })
      .slice(from, to)
      .reduce((most, b) => Math.max(most, roundCents(rules.floor - b)), 0);

  /** What a change does: to these days, and whether bills later on are still short. */
  const tryWith = (changed: ForecastItem[]) => {
    const left = leftWith(changed);
    const later = left ? null : findShortfall({ start, items: changed, today, rules });
    return { items: changed, left, next: later && { amount: later.amount, by: later.by } };
  };

  type Try = Omit<Fix, "perDay" | "until"> & { rank: number; items: ForecastItem[] };
  /** 0: every bill ahead is covered. 1: only these days are. 2: it only helps. */
  const level = (t: Pick<Try, "left" | "next">) => (t.left ? 2 : t.next ? 1 : 0);
  const tries: Try[] = [];

  // Student mode: the next allowance stands in for payday.
  const paydays = rules.endsOn
    ? [rules.endsOn]
    : [
        ...new Set(
          items
            .filter(
              (i) =>
                (i.kind === "payday" || i.kind === "income") &&
                i.amount &&
                !i.transactionId &&
                i.dueOn > today,
            )
            .map((i) => i.dueOn),
        ),
      ].sort();
  for (const item of items.filter((i) => canMove(i, lineNames))) {
    // The first payday that covers every bill ahead, else these days, else helps the most.
    let best: Try | null = null;
    for (const payday of paydays.filter((d) => d > item.dueOn)) {
      const tried = tryWith(items.map((i) => (i === item ? { ...i, dueOn: payday } : i)));
      if (best && level(tried) >= level(best) && tried.left >= best.left) continue;
      best = {
        key: `move|${item.id}`,
        kind: "move",
        id: item.id,
        name: item.name,
        amount: item.amount!,
        dueOn: item.dueOn,
        to: payday,
        rank: isWant(item.category) ? 0 : 3,
        ...tried,
      };
      if (!level(best)) break;
    }
    if (best) tries.push(best);
  }

  if (canSkip) {
    for (const item of items.filter((i) => i.key.startsWith("saving|") && isOwed(i) && i.amount)) {
      tries.push({
        key: `skip|${item.id}|${item.dueOn}`,
        kind: "skip",
        id: item.id,
        name: item.name,
        amount: item.amount!,
        dueOn: item.dueOn,
        to: null,
        rank: 1,
        ...tryWith(items.filter((i) => i !== item)),
      });
    }
  }

  for (const p of pautang) {
    // Already counted in the forecast by then: asking changes nothing.
    const key = `pautang|${p.id}`;
    const counted = items.find((i) => i.key === key);
    if (counted && counted.dueOn <= shortfall.starts) continue;
    const changed: ForecastItem[] = [
      ...items.filter((i) => i.key !== key),
      {
        key,
        kind: "pautang",
        flow: "in",
        id: p.id,
        name: p.name,
        amount: p.amount,
        dueOn: shortfall.starts,
        accountId: null,
        category: null,
        estimate: false,
        transactionId: null,
      },
    ];
    tries.push({
      key: `ask|${p.id}`,
      kind: "ask",
      id: p.id,
      name: p.name,
      amount: p.amount,
      dueOn: p.dueOn,
      to: shortfall.starts,
      rank: 2,
      ...tryWith(changed),
    });
  }

  return tries
    .filter((t) => t.left < shortfall.amount)
    .sort(
      (a, b) => level(a) - level(b) || a.left - b.left || a.rank - b.rank || a.amount - b.amount,
    )
    .slice(0, MAX_FIXES)
    .map((t) => {
      const { plan } = cappedPlan({ start, items: t.items, today, lines, rules });
      const { until } = plan.segments[0];
      return {
        key: t.key,
        kind: t.kind,
        id: t.id,
        name: t.name,
        amount: t.amount,
        dueOn: t.dueOn,
        to: t.to,
        left: t.left,
        next: t.next,
        perDay: plan.perDay,
        until: until < addDays(today, PLAN_DAYS) ? until : null,
      };
    });
}

/** "₱1,800 short by Jan 12", or "₱1,800 short today". */
export function shortfallTitle({ amount, by }: Shortfall, today: string): string {
  return `${formatPeso(amount)} short ${by === today ? "today" : `by ${formatShortDay(by, today)}`}`;
}
