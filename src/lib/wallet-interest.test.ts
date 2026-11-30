import { describe, expect, it } from "vitest";
import type { InterestEstimate } from "@/lib/money";
import { interestToLog } from "@/lib/wallet-interest";

const TODAY = "2026-12-18";
const estimate = (patch: Partial<InterestEstimate> = {}): InterestEstimate => ({
  perDay: 3.28,
  since: "2026-12-15",
  days: 3,
  amount: 9.83,
  credited: null,
  nextPayout: null,
  ...patch,
});

describe("interestToLog", () => {
  it("daily (MariBank): everything since it was last logged, dated today", () => {
    expect(interestToLog({ interestPayout: "daily" }, estimate(), TODAY)).toEqual({
      on: TODAY,
      amount: 9.83,
    });
  });

  it("monthly (GSave) and time deposits: only what the bank credited, on that day", () => {
    const credited = { on: "2026-12-01", from: "2026-11-01", amount: 40 };
    expect(interestToLog({ interestPayout: "monthly" }, estimate({ credited }), TODAY)).toEqual({
      on: "2026-12-01",
      amount: 40,
    });
    expect(interestToLog({ interestPayout: "monthly" }, estimate(), TODAY)).toBeNull();
    expect(interestToLog({ interestPayout: "maturity" }, estimate(), TODAY)).toBeNull();
  });
});
