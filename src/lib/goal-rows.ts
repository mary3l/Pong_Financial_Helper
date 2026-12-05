import { goalProgress, isSpending, type Goal, type SpendTxn } from "@/lib/insights";
import { roundCents } from "@/lib/money";

// Home's "Goals & budgets": running goals first, the soonest to end on top,
// then budgets for this budget period, a few rows in all.

export type GoalRow = {
  kind: "goal" | "budget";
  id: string;
  category: string;
  sub: string | null;
  spent: number;
  limit: number;
  /** A goal's days to go; null for a budget (it's this budget period). */
  daysLeft: number | null;
  tone: "sea" | "sun" | "coral";
};

/** From 80% of a budget used, it's worth a look (as on Plan › Budgets). */
const BUDGET_WARN = 0.8;

export function goalRows({
  goals,
  budgets,
  goalTxns,
  kinsenasTxns,
  today,
  max = 4,
}: {
  goals: Goal[];
  budgets: { id: string; category: string; amount: number }[];
  /** In pesos, from the earliest goal's start to today. */
  goalTxns: SpendTxn[];
  /** In pesos, this budget period. */
  kinsenasTxns: SpendTxn[];
  today: string;
  max?: number;
}): GoalRow[] {
  const rows: GoalRow[] = goals
    .filter((g) => g.endsOn >= today)
    .sort((a, b) => a.endsOn.localeCompare(b.endsOn))
    .map((g) => {
      const p = goalProgress(g, goalTxns, today);
      return {
        kind: "goal",
        id: g.id,
        category: g.category,
        sub: g.subcategory,
        spent: p.spent,
        limit: g.limit,
        daysLeft: p.daysLeft,
        tone: p.status === "over" ? "coral" : p.status === "at_risk" ? "sun" : "sea",
      };
    });
  for (const b of budgets) {
    const spent = roundCents(
      kinsenasTxns
        .filter((t) => isSpending(t) && t.category === b.category)
        .reduce((sum, t) => sum + t.amount, 0),
    );
    rows.push({
      kind: "budget",
      id: b.id,
      category: b.category,
      sub: null,
      spent,
      limit: b.amount,
      daysLeft: null,
      tone: spent > b.amount ? "coral" : spent >= b.amount * BUDGET_WARN ? "sun" : "sea",
    });
  }
  return rows.slice(0, max);
}
