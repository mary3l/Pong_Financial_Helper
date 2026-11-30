import { describe, expect, it } from "vitest";
import { byEarnings, paydaysPerYear, yearlyInterestOn } from "@/lib/payday-saving";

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
