import { describe, expect, it } from "vitest";
import { goalRows } from "@/lib/goal-rows";
import type { Goal, SpendTxn } from "@/lib/insights";

const TODAY = "2026-12-18";
const spend = (amount: number, category = "food", sub: string | null = null): SpendTxn => ({
  type: "expense",
  amount,
  category,
  subcategory: sub,
  occurredOn: TODAY,
});
const goal = (id: string, endsOn: string, limit = 1200): Goal => ({
  id,
  category: "food",
  subcategory: "Wants",
  limit,
  startsOn: "2026-12-01",
  endsOn,
});

describe("goalRows", () => {
  it("running goals first, soonest to end on top, then budgets, up to 4", () => {
    const rows = goalRows({
      goals: [goal("later", "2027-01-10"), goal("soon", "2026-12-23"), goal("ended", "2026-12-17")],
      budgets: [
        { id: "b1", category: "food", amount: 2000 },
        { id: "b2", category: "transport", amount: 800 },
        { id: "b3", category: "fun", amount: 500 },
      ],
      goalTxns: [spend(250, "food", "Wants")],
      kinsenasTxns: [spend(900), spend(700, "transport"), spend(50, "transport", null)],
      today: TODAY,
    });
    expect(rows.map((r) => r.id)).toEqual(["soon", "later", "b1", "b2"]);
    expect(rows[0]).toMatchObject({ spent: 250, limit: 1200, daysLeft: 6, tone: "sea" });
    expect(rows[2]).toMatchObject({ kind: "budget", spent: 900, daysLeft: null, tone: "sea" });
    // ₱750 of ₱800: past 80%.
    expect(rows[3]).toMatchObject({ spent: 750, tone: "sun" });
  });

  it("colours a goal ahead of pace or over, and a budget over", () => {
    // Day 18 of 23: an even pace for ₱260 is about ₱203, and ₱250 is past it.
    const rows = goalRows({
      goals: [goal("ahead", "2026-12-23", 260), goal("over", "2026-12-23", 200)],
      budgets: [{ id: "b1", category: "food", amount: 100 }],
      goalTxns: [spend(250, "food", "Wants")],
      kinsenasTxns: [spend(250)],
      today: TODAY,
    });
    expect(rows.map((r) => r.tone)).toEqual(["sun", "coral", "coral"]);
  });

  it("is empty with no running goals and no budgets", () => {
    expect(
      goalRows({ goals: [], budgets: [], goalTxns: [], kinsenasTxns: [], today: TODAY }),
    ).toEqual([]);
  });
});
