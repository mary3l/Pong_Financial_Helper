import { describe, expect, it } from "vitest";
import type { ForecastItem } from "@/lib/forecast";
import {
  byEarnings,
  goalPerPayday,
  paydaysPerYear,
  periodBudget,
  yearlyInterestOn,
} from "@/lib/payday-saving";

describe("paydaysPerYear", () => {
  it("counts each kind of payday", () => {
    expect(paydaysPerYear({ frequency: "twice_monthly" })).toBe(24);
    expect(paydaysPerYear({ frequency: "monthly" })).toBe(12);
    expect(paydaysPerYear({ frequency: "weekly" })).toBe(52);
    expect(paydaysPerYear({ frequency: "weekly", weeks: [1, 3] })).toBe(24);
    expect(paydaysPerYear({ frequency: "daily", weekdays: [1, 2, 3, 4, 5] })).toBe(260);
  });
});

describe("yearlyInterestOn", () => {
  const maribank = { interestRate: 3.25, interestPayout: "daily" as const };

  it("₱2,000 every kinsenas at 3.25%, after the 20% tax: about ₱650 in a year", () => {
    // ₱48,000 put in over the year, about ₱25,000 in it on average.
    const earned = yearlyInterestOn(maribank, 2000, 24)!;
    expect(earned).toBeGreaterThan(620);
    expect(earned).toBeLessThan(680);
  });

  it("added monthly earns a little less than added daily", () => {
    const monthly = yearlyInterestOn({ ...maribank, interestPayout: "monthly" }, 2000, 24)!;
    expect(monthly).toBeLessThan(yearlyInterestOn(maribank, 2000, 24)!);
    expect(monthly).toBeGreaterThan(600);
  });

  it("is null with no rate, or for a time deposit", () => {
    expect(yearlyInterestOn({ interestRate: null, interestPayout: "daily" }, 2000, 24)).toBeNull();
    expect(yearlyInterestOn({ ...maribank, interestPayout: "maturity" }, 2000, 24)).toBeNull();
  });
});

describe("byEarnings", () => {
  it("puts the wallet that would earn most first, and no interest last", () => {
    const wallets = [
      { id: "cash", interestRate: null, interestPayout: "daily" as const },
      { id: "maribank", interestRate: 3.25, interestPayout: "daily" as const },
      { id: "gotyme", interestRate: 3.5, interestPayout: "monthly" as const },
    ];
    expect(byEarnings(wallets, 2000, 24).map((w) => w.wallet.id)).toEqual([
      "gotyme",
      "maribank",
      "cash",
    ]);
  });
});

describe("periodBudget", () => {
  const item = (patch: Partial<ForecastItem>): ForecastItem => ({
    key: Math.random().toString(),
    kind: "bill",
    flow: "out",
    id: "x",
    name: "x",
    amount: 0,
    dueOn: "2026-12-15",
    accountId: null,
    category: null,
    estimate: false,
    transactionId: null,
    ...patch,
  });
  const items = [
    item({ kind: "payday", flow: "in", amount: 18000, dueOn: "2026-12-15" }),
    item({ amount: 3000, dueOn: "2026-12-20" }),
    item({ amount: 2000, dueOn: "2026-12-29" }),
    // Paid already, or in the next period: not counted.
    item({ amount: 999, dueOn: "2026-12-16", transactionId: "t1" }),
    item({ amount: 999, dueOn: "2026-12-30" }),
    item({ id: "sv", amount: 1000, dueOn: "2026-12-15", setAsideTo: "gotyme" }),
    item({ kind: "payday", flow: "in", amount: 18000, dueOn: "2026-12-30" }),
  ];

  it("counts the next period's pay, bills and savings, from payday to the day before the next", () => {
    expect(periodBudget(items, ["2026-12-15", "2026-12-30"])).toEqual({
      from: "2026-12-15",
      to: "2026-12-29",
      days: 15,
      pay: 18000,
      bills: 5000,
      savings: [{ id: "sv", amount: 1000 }],
    });
  });

  it("needs two paydays, and has no pay when it isn't saved", () => {
    expect(periodBudget(items, ["2026-12-15"])).toBeNull();
    expect(periodBudget([], ["2026-12-04", "2026-12-11"])).toMatchObject({ days: 7, pay: null });
  });
});

describe("goalPerPayday", () => {
  const gotyme = { balance: 20000, goalAmount: 50000, goalDate: "2027-06-30" };

  it("splits what's left over the paydays until the goal, rounded up to ₱50", () => {
    // ₱30,000 over 13 paydays is ₱2,308.
    expect(goalPerPayday(gotyme, 13, "2026-12-10")).toBe(2350);
  });

  it("is null with no goal date ahead, no paydays, or the goal reached", () => {
    expect(goalPerPayday({ ...gotyme, goalDate: null }, 13, "2026-12-10")).toBeNull();
    expect(goalPerPayday({ ...gotyme, goalDate: "2026-12-01" }, 13, "2026-12-10")).toBeNull();
    expect(goalPerPayday(gotyme, 0, "2026-12-10")).toBeNull();
    expect(goalPerPayday({ ...gotyme, balance: 50000 }, 13, "2026-12-10")).toBeNull();
  });
});
