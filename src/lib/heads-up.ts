import { categoryLabel, type UserCategory } from "@/lib/categories";
import { periodContaining, type Period } from "@/lib/dates";
import { countsToward, goalProgress, isSpending, type Goal, type SpendTxn } from "@/lib/insights";
import { formatPeso, roundCents } from "@/lib/money";

// The line under "Saved" after you log a spend: where its goal or budget
// stands now, so you know before Insights tells you days later.

export type HeadsUp = {
  kind: "goal" | "budget";
  category: string;
  /** The goal's subcategory; budgets are per category. */
  sub: string | null;
  /** What's left; below 0 when it's over. */
  left: number;
  /** A goal's days to go, today included. */
  daysLeft: number | null;
};

/**
 * For a buy just logged (already in `txns`, which are in pesos): its running
 * goal, or its category's budget for this budget period (payday to payday,
 * else the kinsenas), whichever has less left. Null when neither covers it.
 */
export function headsUp({
  buy,
  goals,
  budget,
  txns,
  today,
  period = periodContaining(today),
}: {
  buy: SpendTxn;
  goals: Goal[];
  budget: number | null;
  txns: SpendTxn[];
  today: string;
  /** The budget period today is in. */
  period?: Period;
}): HeadsUp | null {
  if (!isSpending(buy)) return null;
  const options: HeadsUp[] = [];

  for (const goal of goals) {
    if (goal.endsOn < today || !countsToward(goal, buy)) continue;
    const p = goalProgress(goal, txns, today);
    options.push({
      kind: "goal",
      category: goal.category,
      sub: goal.subcategory,
      left: roundCents(goal.limit - p.spent),
      daysLeft: p.daysLeft,
    });
  }

  if (budget !== null && buy.occurredOn >= period.start && buy.occurredOn <= period.end) {
    const spent = txns
      .filter(
        (t) =>
          isSpending(t) &&
          t.category === buy.category &&
          t.occurredOn >= period.start &&
          t.occurredOn <= period.end,
      )
      .reduce((a, t) => a + t.amount, 0);
    options.push({
      kind: "budget",
      category: buy.category!,
      sub: null,
      left: roundCents(budget - spent),
      daysLeft: null,
    });
  }

  return options.sort((a, b) => a.left - b.left)[0] ?? null;
}

/** "Food › Wants: ₱300 left · 6 days", "Food budget: over by ₱120". */
export function headsUpLine(h: HeadsUp, custom: readonly UserCategory[]): string {
  const name =
    h.kind === "goal"
      ? categoryLabel("expense", h.category, h.sub, custom)
      : `${categoryLabel("expense", h.category, null, custom)} budget`;
  if (h.left < 0) return `${name}: over by ${formatPeso(-h.left)}`;
  const days = h.daysLeft === null ? "" : ` · ${h.daysLeft} ${h.daysLeft === 1 ? "day" : "days"}`;
  return `${name}: ${formatPeso(h.left)} left${days}`;
}
