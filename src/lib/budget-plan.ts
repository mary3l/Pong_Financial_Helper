import { ADJUSTMENT } from "@/lib/categories";
import { addDays, daysBetween, formatShortDay, periodContaining, type Period } from "@/lib/dates";
import { roundCents, type TransactionType } from "@/lib/money";
import { nextOccurrence, occurrences, previousOccurrence, type Schedule } from "@/lib/schedule";

// Budgets run payday to payday: from your last payday to the day before the
// next one, the same stretch Safe to spend and the forecast think in. Without
// a payday (or with pay every work day, where a period would be one day) they
// keep the calendar kinsenas: the 1st–15th and the 16th–end.
//
// Pong's suggestion splits what the plan lets you spend this period across
// your categories by what you usually spend, cutting wants before needs.

export type BudgetPeriod = Period & {
  /** True when it runs payday to payday; false for the calendar kinsenas. */
  byPayday: boolean;
};

/** The budget period `date` is in. */
export function budgetPeriod(date: string, payday: Schedule | null): BudgetPeriod {
  if (payday && payday.frequency !== "daily") {
    const paidToday = occurrences(payday, date, addDays(date, 1)).length > 0;
    const start = paidToday ? date : previousOccurrence(payday, date);
    const next = nextOccurrence(payday, date);
    if (start && next) return { start, end: addDays(next, -1), byPayday: true };
  }
  return { ...periodContaining(date), byPayday: false };
}

/** How many days a period has, both ends counted. */
export function periodDays(period: Period): number {
  return daysBetween(period.start, period.end) + 1;
}

// ── Pong's suggestion ───────────────────────────────────────────────────

/** Scheduled elsewhere (bills, fees, government) or not spending at all. */
const LEFT_OUT = new Set(["bills", "fees", "gov", ADJUSTMENT]);
/** Needs are trimmed last. Everything else, your own categories included, is a want. */
const NEEDS = new Set(["groceries", "food", "transport", "load", "health", "family"]);
/** Wants are cut to no less than this share of usual before any need is touched. */
export const WANT_FLOOR = 0.5;
/** Days of spending a usual is worked out from, and the least it needs to go on. */
export const USUAL_DAYS = 90;
export const MIN_HISTORY_DAYS = 14;
/** A usual under this per period isn't worth a budget line. */
export const MIN_LINE = 100;

export function isNeed(category: string): boolean {
  return NEEDS.has(category);
}

/** Categories a budget makes sense for. */
export function isBudgetable(category: string): boolean {
  return category.length > 0 && !LEFT_OUT.has(category);
}

type Txn = { type: TransactionType; amount: number; category: string | null; occurredOn: string };

/**
 * What you usually spend per category in a period as long as `period`, from
 * the USUAL_DAYS before it. Counted from your first spend in that window, so
 * the weeks before you started logging don't pull it down. Empty with less
 * than MIN_HISTORY_DAYS to go on. `txns` are in pesos.
 */
export function usualPerPeriod(txns: Txn[], period: Period): Map<string, number> {
  const from = addDays(period.start, -USUAL_DAYS);
  const spends = txns.filter(
    (t) =>
      t.type === "expense" &&
      t.category &&
      isBudgetable(t.category) &&
      t.occurredOn >= from &&
      t.occurredOn < period.start,
  );
  const usual = new Map<string, number>();
  if (!spends.length) return usual;
  const first = spends.reduce((min, t) => (t.occurredOn < min ? t.occurredOn : min), period.start);
  const days = daysBetween(first, period.start);
  if (days < MIN_HISTORY_DAYS) return usual;
  const totals = new Map<string, number>();
  for (const t of spends) totals.set(t.category!, (totals.get(t.category!) ?? 0) + t.amount);
  const scale = periodDays(period) / days;
  for (const [key, total] of totals) usual.set(key, roundCents(total * scale));
  return usual;
}

/** Up to the next ₱10 under ₱200, else the next ₱50 (as Insights' tidy). */
function roundUp(amount: number): number {
  const step = amount < 200 ? 10 : 50;
  return Math.ceil(amount / step) * step;
}

/** Down to ₱10 under ₱200, else ₱50: a cut amount never pushes the total over. */
function roundDown(amount: number): number {
  const step = amount < 200 ? 10 : 50;
  return Math.floor(amount / step) * step;
}

export type SuggestedLine = {
  category: string;
  amount: number;
  /** Usual for a period this long; null when it's kept from your budget (no history). */
  usual: number | null;
  /** Your budget now, if you have one. */
  current: number | null;
  /** How much under the starting amount it was cut, in percent (0 when it wasn't). */
  cut: number;
  need: boolean;
};

export type Suggestion = {
  /** What the plan lets you spend this period, down to ₱50. */
  pool: number;
  lines: SuggestedLine[];
  total: number;
  /** pool − total: unplanned money, a buffer or savings. */
  spare: number;
  /**
   * "usual" when it all fit, "wants" when only wants were cut, "needs" when
   * needs were cut too but keep at least WANT_FLOOR of their usual, "tight"
   * when even that wasn't enough.
   */
  kind: "usual" | "wants" | "needs" | "tight";
  /** Categories cut to nothing (dropped from the lines). */
  dropped: string[];
};

/**
 * Splits `pool` across categories. Each starts at its usual (rounded up), or
 * your current budget when there's no history for it. If they fit, that's it.
 * If not, it cuts in four steps, each by the same share across the group,
 * each starting only once the one before is used up: wants down to
 * WANT_FLOOR of where they started, needs down to WANT_FLOOR, wants down to
 * nothing, and needs below WANT_FLOOR last. Cut lines round down, so the
 * total never goes over the pool. Null when there's nothing to go on or no
 * money to split.
 */
export function suggestBudgets({
  pool,
  usual,
  budgets,
}: {
  pool: number;
  usual: Map<string, number>;
  budgets: { category: string; amount: number }[];
}): Suggestion | null {
  const free = roundDown(Math.max(0, pool));
  const current = new Map(budgets.map((b) => [b.category, b.amount]));
  const keys = new Set<string>();
  for (const [key, amount] of usual) if (isBudgetable(key) && amount >= MIN_LINE) keys.add(key);
  for (const b of budgets)
    if (isBudgetable(b.category) && !usual.has(b.category)) keys.add(b.category);
  if (!keys.size || free <= 0) return null;

  const base = [...keys].map((category) => {
    const u = usual.get(category);
    return {
      category,
      start: u !== undefined ? roundUp(u) : current.get(category)!,
      usual: u ?? null,
      need: isNeed(category),
    };
  });
  const sum = (xs: { start: number }[]) => xs.reduce((a, x) => a + x.start, 0);
  const startTotal = sum(base);
  const wants = base.filter((b) => !b.need);
  const needs = base.filter((b) => b.need);

  let wantShare = 0;
  let needShare = 0;
  if (startTotal > free) {
    const gap = startTotal - free;
    const wantTotal = sum(wants);
    const needTotal = sum(needs);
    // Each step frees part of a group; a group that's empty frees nothing.
    const steps = [
      { want: true, from: 0, to: 1 - WANT_FLOOR },
      { want: false, from: 0, to: 1 - WANT_FLOOR },
      { want: true, from: 1 - WANT_FLOOR, to: 1 },
      { want: false, from: 1 - WANT_FLOOR, to: 1 },
    ];
    let left = gap;
    for (const step of steps) {
      const total = step.want ? wantTotal : needTotal;
      if (left <= 0 || total <= 0) continue;
      const share = Math.min(step.to, step.from + left / total);
      left -= (share - step.from) * total;
      if (step.want) wantShare = share;
      else needShare = share;
    }
  }

  const lines: SuggestedLine[] = [];
  const dropped: string[] = [];
  for (const b of base) {
    const share = b.need ? needShare : wantShare;
    const amount = share > 0 ? roundDown(roundCents(b.start * (1 - share))) : b.start;
    if (amount <= 0) {
      dropped.push(b.category);
      continue;
    }
    lines.push({
      category: b.category,
      amount,
      usual: b.usual,
      current: current.get(b.category) ?? null,
      cut: share > 0 ? Math.round((1 - amount / b.start) * 100) : 0,
      need: b.need,
    });
  }
  // Needs first, then the biggest.
  lines.sort((a, b) => Number(b.need) - Number(a.need) || b.amount - a.amount);
  const total = roundCents(lines.reduce((a, l) => a + l.amount, 0));
  return {
    pool: free,
    lines,
    total,
    spare: roundCents(free - total),
    kind:
      needShare > 1 - WANT_FLOOR + 1e-9
        ? "tight"
        : needShare > 0
          ? "needs"
          : wantShare > 0
            ? "wants"
            : "usual",
    dropped,
  };
}

/**
 * What the plan lets you spend over the period: the day-to-day spending
 * you've already done in it, plus the plan's daily amounts from today to its
 * last day. `planned` is planSpend over [today, end + 1).
 */
export function periodPool({ spentBefore, planned }: { spentBefore: number; planned: number }) {
  return roundCents(Math.max(0, spentBefore) + Math.max(0, planned));
}

/** "Fun and Shopping were cut so bills are covered until Dec 29." */
export function suggestionWhy(
  s: Suggestion,
  label: (category: string) => string,
  endLabel: string,
): string {
  const names = (keys: string[]) => {
    const ls = keys.map(label);
    return ls.length <= 1 ? (ls[0] ?? "") : `${ls.slice(0, -1).join(", ")} and ${ls.at(-1)}`;
  };
  if (s.kind === "usual") {
    return s.spare > 0
      ? `Your usual spending fits, with some left over until ${endLabel}.`
      : `Your usual spending just fits until ${endLabel}.`;
  }
  const cutWants = s.lines.filter((l) => !l.need && l.cut > 0).map((l) => l.category);
  if (s.kind === "wants") {
    return `${names(cutWants)} ${cutWants.length === 1 ? "was" : "were"} cut so your bills are covered until ${endLabel}.`;
  }
  if (s.kind === "needs") {
    return cutWants.length
      ? `${names(cutWants)} ${cutWants.length === 1 ? "was" : "were"} cut most, so needs keep at least half until ${endLabel}.`
      : `Needs were trimmed to fit until ${endLabel}.`;
  }
  return `Wants and needs were both cut: money is tight until ${endLabel}.`;
}

/** "Dec 15 – 29", or "Dec 30 – Jan 14" when it crosses into another month. */
export function formatBudgetPeriod(period: Period, todayStr: string): string {
  const end =
    period.start.slice(0, 7) === period.end.slice(0, 7)
      ? String(Number(period.end.slice(8)))
      : formatShortDay(period.end, todayStr);
  return `${formatShortDay(period.start, todayStr)} – ${end}`;
}
