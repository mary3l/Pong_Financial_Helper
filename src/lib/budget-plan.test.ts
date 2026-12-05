import { describe, expect, it } from "vitest";
import {
  budgetPeriod,
  formatBudgetPeriod,
  isBudgetable,
  periodDays,
  periodPool,
  suggestBudgets,
  suggestionWhy,
  usualPerPeriod,
} from "@/lib/budget-plan";
import type { Schedule } from "@/lib/schedule";

const twice: Schedule = { frequency: "twice_monthly", day1: 15, day2: 30 };
const monthly: Schedule = { frequency: "monthly", day1: 25, day2: null };
const weekly: Schedule = { frequency: "weekly", day1: 5, day2: null };

describe("budgetPeriod", () => {
  it("runs from the last payday to the day before the next", () => {
    expect(budgetPeriod("2026-12-16", twice)).toEqual({
      start: "2026-12-15",
      end: "2026-12-29",
      byPayday: true,
    });
    expect(budgetPeriod("2026-12-05", twice)).toEqual({
      start: "2026-11-30",
      end: "2026-12-14",
      byPayday: true,
    });
  });

  it("starts today on payday", () => {
    expect(budgetPeriod("2026-12-30", twice)).toEqual({
      start: "2026-12-30",
      end: "2027-01-14",
      byPayday: true,
    });
  });

  it("handles a monthly and a weekly payday", () => {
    expect(budgetPeriod("2026-12-05", monthly)).toEqual({
      start: "2026-11-25",
      end: "2026-12-24",
      byPayday: true,
    });
    // Dec 4, 2026 is a Friday.
    expect(budgetPeriod("2026-12-05", weekly)).toEqual({
      start: "2026-12-04",
      end: "2026-12-10",
      byPayday: true,
    });
  });

  it("keeps the calendar kinsenas without a payday, or with daily pay", () => {
    expect(budgetPeriod("2026-12-16", null)).toEqual({
      start: "2026-12-16",
      end: "2026-12-31",
      byPayday: false,
    });
    expect(budgetPeriod("2026-12-05", { frequency: "daily", day1: 1, day2: null })).toEqual({
      start: "2026-12-01",
      end: "2026-12-15",
      byPayday: false,
    });
  });

  it("counts days with both ends", () => {
    expect(periodDays({ start: "2026-12-15", end: "2026-12-29" })).toBe(15);
  });
});

describe("usualPerPeriod", () => {
  const period = { start: "2026-12-15", end: "2026-12-29" };
  const spend = (category: string, amount: number, occurredOn: string) => ({
    type: "expense" as const,
    amount,
    category,
    occurredOn,
  });

  it("scales the last 90 days to the period's length", () => {
    // 30 days of history (Nov 15 → Dec 15), ₱6,000 on food: ₱3,000 per 15 days.
    const usual = usualPerPeriod(
      [spend("food", 4000, "2026-11-15"), spend("food", 2000, "2026-12-01")],
      period,
    );
    expect(usual.get("food")).toBe(3000);
  });

  it("leaves out bills, fees, gov, adjustments, income and this period's spending", () => {
    const usual = usualPerPeriod(
      [
        spend("food", 3000, "2026-11-15"),
        spend("bills", 5000, "2026-11-20"),
        spend("fees", 50, "2026-11-20"),
        spend("gov", 500, "2026-11-20"),
        spend("adjustment", 900, "2026-11-20"),
        spend("food", 9999, "2026-12-15"),
        { type: "income" as const, amount: 20000, category: "salary", occurredOn: "2026-11-30" },
      ],
      period,
    );
    expect([...usual.keys()]).toEqual(["food"]);
  });

  it("needs two weeks of history", () => {
    expect(usualPerPeriod([spend("food", 3000, "2026-12-05")], period).size).toBe(0);
    expect(usualPerPeriod([], period).size).toBe(0);
  });
});

describe("suggestBudgets", () => {
  const usual = new Map([
    ["groceries", 4000],
    ["food", 3000],
    ["transport", 1500],
    ["fun", 1500],
    ["shopping", 1000],
  ]);
  const amounts = (s: ReturnType<typeof suggestBudgets>) =>
    Object.fromEntries(s!.lines.map((l) => [l.category, l.amount]));

  it("gives each category its usual when it fits, and shows what's spare", () => {
    const s = suggestBudgets({ pool: 12_000, usual, budgets: [] })!;
    expect(s.kind).toBe("usual");
    expect(s.total).toBe(11_000);
    expect(s.spare).toBe(1000);
    expect(s.lines.every((l) => l.cut === 0)).toBe(true);
  });

  it("cuts wants first, by the same share each (the worked example)", () => {
    const s = suggestBudgets({ pool: 9750, usual, budgets: [] })!;
    expect(s.kind).toBe("wants");
    expect(amounts(s)).toEqual({
      groceries: 4000,
      food: 3000,
      transport: 1500,
      fun: 750,
      shopping: 500,
    });
    expect(s.total).toBe(9750);
    expect(s.lines.find((l) => l.category === "fun")!.cut).toBe(50);
  });

  it("trims needs once wants are at half, never over the pool", () => {
    const s = suggestBudgets({ pool: 7000, usual, budgets: [] })!;
    expect(s.kind).toBe("needs");
    expect(amounts(s).fun).toBe(750);
    expect(amounts(s).shopping).toBe(500);
    expect(s.total).toBeLessThanOrEqual(7000);
    expect(s.lines.find((l) => l.category === "groceries")!.cut).toBeGreaterThan(0);
  });

  it("puts needs first, then the biggest", () => {
    const s = suggestBudgets({ pool: 12_000, usual, budgets: [] })!;
    expect(s.lines.map((l) => l.category)).toEqual([
      "groceries",
      "food",
      "transport",
      "fun",
      "shopping",
    ]);
  });

  it("rounds usuals up and keeps a budget with no history as it is", () => {
    const s = suggestBudgets({
      pool: 20_000,
      usual: new Map([["food", 2_020]]),
      budgets: [{ category: "health", amount: 800 }],
    })!;
    expect(amounts(s)).toEqual({ food: 2050, health: 800 });
    expect(s.lines.find((l) => l.category === "health")).toMatchObject({
      usual: null,
      current: 800,
    });
  });

  it("skips small usuals and categories scheduled elsewhere", () => {
    const s = suggestBudgets({
      pool: 20_000,
      usual: new Map([
        ["food", 2000],
        ["gifts", 60],
      ]),
      budgets: [{ category: "bills", amount: 3000 }],
    })!;
    expect(Object.keys(amounts(s))).toEqual(["food"]);
  });

  it("keeps needs at half and cuts wants harder first when money is tight", () => {
    // The design review's worked example.
    const s = suggestBudgets({
      pool: 1500,
      usual: new Map([
        ["food", 1500],
        ["health", 500],
        ["fun", 1600],
        ["gifts", 1000],
        ["shopping", 300],
      ]),
      budgets: [],
    })!;
    expect(s.kind).toBe("needs");
    expect(amounts(s)).toEqual({ food: 750, health: 250, fun: 250, gifts: 170, shopping: 50 });
    expect(s.lines.find((l) => l.category === "food")!.cut).toBe(50);
    expect(s.lines.find((l) => l.category === "fun")!.cut).toBe(84);
    expect(s.total).toBe(1470);
    expect(s.spare).toBe(30);
  });

  it("drops wants cut to nothing before needs go below half", () => {
    const s = suggestBudgets({
      pool: 50,
      usual: new Map([
        ["food", 3000],
        ["fun", 200],
      ]),
      budgets: [],
    })!;
    expect(s.kind).toBe("tight");
    expect(s.dropped).toEqual(["fun"]);
    expect(amounts(s)).toEqual({ food: 50 });
    expect(s.total).toBeLessThanOrEqual(50);
  });

  it("never goes over the pool, whatever the pool", () => {
    for (let pool = 100; pool <= 12_000; pool += 137) {
      const s = suggestBudgets({ pool, usual, budgets: [] })!;
      expect(s.total).toBeLessThanOrEqual(s.pool);
    }
  });

  it("cuts wants below half when there are no needs", () => {
    const s = suggestBudgets({
      pool: 400,
      usual: new Map([["fun", 1000]]),
      budgets: [],
    })!;
    expect(amounts(s)).toEqual({ fun: 400 });
    expect(s.kind).toBe("wants");
  });

  it("cuts only needs when there are no wants", () => {
    const s = suggestBudgets({
      pool: 1500,
      usual: new Map([["food", 3000]]),
      budgets: [],
    })!;
    expect(amounts(s)).toEqual({ food: 1500 });
    expect(s.kind).toBe("needs");
  });

  it("has nothing to say with no history or no money", () => {
    expect(suggestBudgets({ pool: 10_000, usual: new Map(), budgets: [] })).toBeNull();
    expect(suggestBudgets({ pool: 0, usual, budgets: [] })).toBeNull();
    expect(suggestBudgets({ pool: -500, usual, budgets: [] })).toBeNull();
  });
});

describe("periodPool", () => {
  it("adds what you've spent this period to what the plan allows from today", () => {
    expect(periodPool({ spentBefore: 1200, planned: 8550 })).toBe(9750);
    expect(periodPool({ spentBefore: -5, planned: -10 })).toBe(0);
  });
});

describe("suggestionWhy", () => {
  const label = (k: string) => k[0].toUpperCase() + k.slice(1);
  const usual = new Map([
    ["food", 3000],
    ["fun", 1500],
    ["shopping", 1000],
  ]);

  it("says it fits, with or without some left", () => {
    expect(
      suggestionWhy(suggestBudgets({ pool: 9000, usual, budgets: [] })!, label, "Dec 29"),
    ).toBe("Your usual spending fits, with some left over until Dec 29.");
    expect(
      suggestionWhy(suggestBudgets({ pool: 5500, usual, budgets: [] })!, label, "Dec 29"),
    ).toBe("Your usual spending just fits until Dec 29.");
  });

  it("names the wants it cut", () => {
    expect(
      suggestionWhy(suggestBudgets({ pool: 4500, usual, budgets: [] })!, label, "Dec 29"),
    ).toBe("Fun and Shopping were cut so your bills are covered until Dec 29.");
    const one = suggestBudgets({
      pool: 3500,
      usual: new Map([
        ["food", 3000],
        ["fun", 1000],
      ]),
      budgets: [],
    })!;
    expect(suggestionWhy(one, label, "Dec 29")).toBe(
      "Fun was cut so your bills are covered until Dec 29.",
    );
  });

  it("says wants were cut most when needs keep at least half", () => {
    expect(
      suggestionWhy(suggestBudgets({ pool: 2000, usual, budgets: [] })!, label, "Dec 29"),
    ).toBe("Fun and Shopping were cut most, so needs keep at least half until Dec 29.");
    const onlyNeeds = suggestBudgets({
      pool: 2000,
      usual: new Map([["food", 3000]]),
      budgets: [],
    })!;
    expect(suggestionWhy(onlyNeeds, label, "Dec 29")).toBe(
      "Needs were trimmed to fit until Dec 29.",
    );
  });

  it("says money is tight when needs go below half", () => {
    expect(
      suggestionWhy(suggestBudgets({ pool: 1000, usual, budgets: [] })!, label, "Dec 29"),
    ).toBe("Wants and needs were both cut: money is tight until Dec 29.");
  });

  it("accepts any category as budgetable except those scheduled elsewhere", () => {
    expect(isBudgetable("u_coffee")).toBe(true);
    expect(isBudgetable("bills")).toBe(false);
    expect(isBudgetable("")).toBe(false);
  });
});

describe("formatBudgetPeriod", () => {
  it("names the end day alone in the same month, else with its month", () => {
    expect(formatBudgetPeriod({ start: "2026-12-15", end: "2026-12-29" }, "2026-12-16")).toBe(
      "Dec 15 – 29",
    );
    expect(formatBudgetPeriod({ start: "2026-12-30", end: "2027-01-14" }, "2026-12-30")).toBe(
      "Dec 30 – Jan 14, 2027",
    );
  });
});
