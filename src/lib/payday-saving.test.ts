import { describe, expect, it } from "vitest";
import type { ForecastItem } from "@/lib/forecast";
import {
  byEarnings,
  dailyWithSaving,
  goalPerPayday,
  paydaysPerYear,
  spareEachPayday,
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

describe("what you can spare each payday, from what you really have", () => {
  const TODAY = "2026-12-10";
  const item = (patch: Partial<ForecastItem>): ForecastItem => ({
    key: `${patch.kind ?? "bill"}|${patch.id ?? "x"}|${patch.dueOn}`,
    kind: "bill",
    flow: "out",
    id: "x",
    name: "x",
    amount: 0,
    dueOn: TODAY,
    accountId: null,
    category: null,
    estimate: false,
    transactionId: null,
    ...patch,
  });
  const paydays = ["2026-12-15", "2026-12-30", "2027-01-15", "2027-01-30"];
  const items = [
    ...paydays.map((d) => item({ kind: "payday", flow: "in", id: "pay", amount: 18000, dueOn: d })),
    item({ id: "rent", amount: 6000, dueOn: "2026-12-20" }),
    item({ id: "rent", amount: 6000, dueOn: "2027-01-20" }),
  ];
  const base = { start: 3000, items, today: TODAY, paydays, usualPerDay: 450, savingId: null };

  it("is the most you can save and still have what you usually spend a day", () => {
    const spare = spareEachPayday(base);
    expect(spare).toBeGreaterThan(0);
    expect(spare % 50).toBe(0);
    expect(dailyWithSaving({ ...base, amount: spare }).perDay).toBeGreaterThanOrEqual(450);
    expect(dailyWithSaving({ ...base, amount: spare + 50 }).perDay).toBeLessThan(450);
    // ₱3,000 until Dec 15 is tight, but the saving comes out of the next pay and never cuts it.
    expect(dailyWithSaving({ ...base, amount: spare }).now).toBe(
      dailyWithSaving({ ...base, amount: 0 }).now,
    );
  });

  it("is 0 when your spending money is already short, whatever your pay", () => {
    // ₱20,000 of bills before payday with ₱3,000 in your wallets.
    const short = [...items, item({ id: "tuition", amount: 20000, dueOn: "2026-12-12" })];
    expect(spareEachPayday({ ...base, items: short })).toBe(0);
    expect(dailyWithSaving({ ...base, items: short, amount: 0 }).short).toBe(true);
    // Or when you usually spend more than the plan gives you.
    expect(spareEachPayday({ ...base, usualPerDay: 5000 })).toBe(0);
    expect(spareEachPayday({ ...base, paydays: [] })).toBe(0);
  });

  it("counts your other savings, and not the one you're changing", () => {
    const saving = paydays.map((d) =>
      item({ key: `saving|sv|${d}`, id: "sv", amount: 2000, dueOn: d, setAsideTo: "gotyme" }),
    );
    const spare = spareEachPayday(base);
    const withOther = [...items, ...saving];
    expect(spareEachPayday({ ...base, items: withOther })).toBe(spare - 2000);
    expect(spareEachPayday({ ...base, items: withOther, savingId: "sv" })).toBe(spare);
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
