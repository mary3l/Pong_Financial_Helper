import { describe, expect, it } from "vitest";
import { headsUp, headsUpLine } from "@/lib/heads-up";
import type { Goal, SpendTxn } from "@/lib/insights";

const TODAY = "2026-12-18";
const spend = (amount: number, sub: string | null = "Wants", occurredOn = TODAY): SpendTxn => ({
  type: "expense",
  amount,
  category: "food",
  subcategory: sub,
  occurredOn,
});
const wants: Goal = {
  id: "g1",
  category: "food",
  subcategory: "Wants",
  limit: 1200,
  startsOn: "2026-11-30",
  endsOn: "2026-12-23",
};

describe("headsUp", () => {
  // ₱750 before today, then the ₱150 just logged.
  const buy = spend(150);
  const txns = [spend(400, "Wants", "2026-12-02"), spend(350, "wants", "2026-12-17"), buy];

  it("shows what's left of the goal and its days to go", () => {
    expect(headsUp({ buy, goals: [wants], budget: null, txns, today: TODAY })).toEqual({
      kind: "goal",
      category: "food",
      sub: "Wants",
      left: 300,
      daysLeft: 6,
    });
  });

  it("counts the budget over the pay period when one is given", () => {
    // Paid Nov 30 and Dec 15: Dec 2's ₱400 is in the Nov 30 – Dec 14 period, not this one.
    const period = { start: "2026-12-15", end: "2026-12-29" };
    expect(headsUp({ buy, goals: [], budget: 1000, txns, today: TODAY, period })).toMatchObject({
      kind: "budget",
      left: 500,
    });
    const before = { start: "2026-11-30", end: "2026-12-14" };
    expect(
      headsUp({ buy, goals: [], budget: 1000, txns, today: TODAY, period: before }),
    ).toBeNull();
  });

  it("shows the budget for this kinsenas, over when it's past it", () => {
    // Dec 16–31: ₱350 + ₱150 + ₱600 of Needs = ₱1,100 against ₱1,000.
    const all = [...txns, spend(600, "Needs", "2026-12-16")];
    expect(headsUp({ buy, goals: [], budget: 1000, txns: all, today: TODAY })).toEqual({
      kind: "budget",
      category: "food",
      sub: null,
      left: -100,
      daysLeft: null,
    });
  });

  it("with both, shows the one with less left", () => {
    expect(headsUp({ buy, goals: [wants], budget: 5000, txns, today: TODAY })?.kind).toBe("goal");
    expect(headsUp({ buy, goals: [wants], budget: 600, txns, today: TODAY })).toMatchObject({
      kind: "budget",
      left: 100,
    });
  });

  it("says nothing when no running goal or this kinsenas's budget covers it", () => {
    const none = (b: SpendTxn, goals: Goal[], budget: number | null) =>
      headsUp({ buy: b, goals, budget, txns: [b], today: TODAY });
    expect(none(buy, [], null)).toBeNull();
    // Another subcategory, a goal that has ended, a buy dated last kinsenas, income.
    expect(none(spend(150, "Needs"), [wants], null)).toBeNull();
    expect(none(buy, [{ ...wants, endsOn: "2026-12-17" }], null)).toBeNull();
    expect(none(spend(150, "Wants", "2026-12-10"), [], 1000)).toBeNull();
    expect(none({ ...buy, type: "income" }, [wants], 1000)).toBeNull();
  });
});

describe("headsUpLine", () => {
  it("reads as one short line", () => {
    const goal = { kind: "goal", category: "food", sub: "Wants", left: 300, daysLeft: 6 } as const;
    expect(headsUpLine(goal, [])).toBe("Food › Wants: ₱300 left · 6 days");
    expect(headsUpLine({ ...goal, daysLeft: 1 }, [])).toBe("Food › Wants: ₱300 left · 1 day");
    expect(
      headsUpLine({ kind: "budget", category: "food", sub: null, left: -120, daysLeft: null }, []),
    ).toBe("Food budget: over by ₱120");
  });
});
