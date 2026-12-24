import { describe, expect, it } from "vitest";
import type { Period } from "@/lib/dates";
import {
  KINSENA,
  changeFor,
  contributions,
  cutoffContaining,
  cutoffDaysText,
  cutoffChangeProblem,
  cutoffRuleOf,
  cutoffRuleText,
  cutoffsPaidOn,
  pageRule,
  typicalCutoffPay,
  usualFor,
  formatCutoff,
  isCutoffDays,
  nextCutoff,
  previousCutoff,
  cutoffFor,
  cutoffPay,
  daysFor,
  deductionsOn,
  defaultDeductions,
  employeeShare,
  resolveDeductions,
  salaryLoansOf,
  withholdingTax,
  minutesLate,
  monthToCheck,
  paySummary,
  paydayLabel,
  paydaysIn,
  overtimeMinutes,
  pagibigContribution,
  paydayAmounts,
  paydayFor,
  payForCutoff,
  philhealthContribution,
  rateOf,
  sameRate,
  settingsFor,
  sssContribution,
  sssSalaryCredit,
  taxOnGross,
  taxPayments,
  upcomingTaxPayments,
  type PayrollDay,
  type PayrollRecords,
  type PayrollSettings,
} from "@/lib/payroll";

const settings: PayrollSettings = {
  dailyRate: 800,
  hoursPerDay: 8,
  startTime: "08:00",
  overtimeRate: 1,
  monthlyBase: null,
  startedOn: null,
  paySss: true,
  payPhilhealth: true,
  payPagibig: true,
  payTax: true,
  sssAmount: null,
  philhealthAmount: null,
  pagibigAmount: null,
};

const NOV_1 = { start: "2026-11-01", end: "2026-11-15" };

describe("late and overtime", () => {
  it("counts minutes after the start time", () => {
    expect(minutesLate("08:00", settings)).toBe(0);
    expect(minutesLate("07:45", settings)).toBe(0);
    expect(minutesLate("08:17", settings)).toBe(17);
    expect(minutesLate(null, settings)).toBe(0);
    // Never more than a full day.
    expect(minutesLate("23:00", settings)).toBe(480);
  });

  it("measures overtime, past midnight too", () => {
    expect(overtimeMinutes({ start: "17:00", end: "20:30" })).toBe(210);
    expect(overtimeMinutes({ start: "22:00", end: "01:00" })).toBe(180);
  });
});

describe("cutoff pay", () => {
  it("defaults to weekdays worked", () => {
    // Nov 1–15, 2026: Nov 1 is a Sunday, so 10 weekdays.
    const days = daysFor(NOV_1, new Map(), null);
    expect(days.filter((d) => d.status === "worked")).toHaveLength(10);
    expect(cutoffPay(settings, days, []).total).toBe(8000);
  });

  it("leaves are unpaid, late is per minute, overtime per hour", () => {
    const saved = new Map<string, PayrollDay>([
      [
        "2026-11-03",
        { date: "2026-11-03", status: "leave", leaveType: "sick", note: "Fever", timeIn: null },
      ],
      [
        "2026-11-04",
        { date: "2026-11-04", status: "worked", leaveType: null, note: null, timeIn: "08:30" },
      ],
    ]);
    const days = daysFor(NOV_1, saved, null);
    const pay = cutoffPay(settings, days, [{ date: "2026-11-07", start: "08:00", end: "12:00" }]);
    expect(pay.workedDays).toBe(9);
    expect(pay.sickDays).toBe(1);
    expect(pay.basePay).toBe(7200);
    // ₱100/hour → 30 minutes late = ₱50.
    expect(pay.lateMinutes).toBe(30);
    expect(pay.lateDeduction).toBe(50);
    // 4 hours on a Saturday at ₱100/hour.
    expect(pay.overtimePay).toBe(400);
    expect(pay.total).toBe(7550);
  });

  it("applies the overtime rate", () => {
    const pay = cutoffPay(
      { ...settings, overtimeRate: 1.25 },
      [],
      [{ date: "2026-11-02", start: "17:00", end: "19:00" }],
    );
    expect(pay.overtimePay).toBe(250);
  });

  it("skips days before you started", () => {
    const days = daysFor(NOV_1, new Map(), "2026-11-09");
    expect(days.filter((d) => d.status === "worked")).toHaveLength(5);
  });

  it("is an estimate until saved and over", () => {
    const records: PayrollRecords = { settings, days: [], overtime: [] };
    expect(payForCutoff(records, NOV_1, "2026-11-20").estimate).toBe(true);
    const saved = {
      ...records,
      days: [
        {
          date: "2026-11-02",
          status: "worked" as const,
          leaveType: null,
          note: null,
          timeIn: null,
        },
      ],
    };
    expect(payForCutoff(saved, NOV_1, "2026-11-10").estimate).toBe(true);
    expect(payForCutoff(saved, NOV_1, "2026-11-20").estimate).toBe(false);
  });

  it("pays each cutoff on the payday after it", () => {
    const schedule = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };
    expect(cutoffFor("2026-11-15")).toEqual({ start: "2026-10-16", end: "2026-10-31" });
    expect(cutoffFor("2026-11-30")).toEqual(NOV_1);
    expect(cutoffFor("2026-01-15")).toEqual({ start: "2025-12-16", end: "2025-12-31" });
    expect(paydayFor(NOV_1, schedule)).toBe("2026-11-30");
    expect(paydayFor({ start: "2026-11-16", end: "2026-11-30" }, schedule)).toBe("2026-12-15");
    expect(paydayFor({ start: "2027-02-01", end: "2027-02-15" }, schedule)).toBe("2027-02-28");
  });

  it("gives each payday the cutoff before it", () => {
    const records: PayrollRecords = { settings, days: [], overtime: [] };
    const amounts = paydayAmounts(
      records,
      { frequency: "twice_monthly", day1: 15, day2: 30 },
      "2026-11-01",
      "2026-12-01",
      "2026-11-04",
    );
    // Nov 15 pays Oct 16–31: 11 weekdays. Nov 30 pays Nov 1–15: 10 weekdays.
    expect(amounts).toEqual({
      "2026-11-15": { amount: 8800, estimate: true },
      "2026-11-30": { amount: 8000, estimate: true },
    });
  });

  it("takes your office's contributions off the month's last payday", () => {
    const gsis = { id: "g", name: "GSIS", amount: 1800 };
    const union = { id: "u", name: "Union dues", amount: 200 };
    const records: PayrollRecords = {
      settings,
      days: [],
      overtime: [],
      deductions: [gsis, union],
    };
    const amounts = paydayAmounts(
      records,
      { frequency: "twice_monthly", day1: 15, day2: 30 },
      "2026-11-01",
      "2026-12-01",
      "2026-11-04",
    );
    expect(amounts["2026-11-15"]).toEqual({ amount: 8800, estimate: true });
    expect(amounts["2026-11-30"]).toEqual({
      amount: 6000,
      estimate: true,
      gross: 8000,
      deductions: [gsis, union],
    });
  });

  it("finds the month's last payday, weekly too", () => {
    const fridays = { frequency: "weekly" as const, day1: 5, day2: null };
    const gsis = [{ id: "g", name: "GSIS", amount: 1800 }];
    // November 2026's Fridays: 6, 13, 20, 27.
    expect(deductionsOn("2026-11-20", fridays, gsis)).toEqual([]);
    expect(deductionsOn("2026-11-27", fridays, gsis)).toEqual(gsis);
    expect(deductionsOn("2026-11-27", fridays, [])).toEqual([]);
  });

  it("never goes below ₱0", () => {
    const records: PayrollRecords = {
      settings,
      days: [],
      overtime: [],
      deductions: [{ id: "g", name: "GSIS", amount: 99999 }],
    };
    const paydays = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };
    expect(
      paydayAmounts(records, paydays, "2026-11-30", "2026-12-01", "2026-11-04")["2026-11-30"]
        .amount,
    ).toBe(0);
  });
});

describe("contributions", () => {
  it("rounds SSS salary credit to the nearest ₱500 within limits", () => {
    expect(sssSalaryCredit(3000)).toBe(5000);
    expect(sssSalaryCredit(17599)).toBe(17500);
    expect(sssSalaryCredit(17750)).toBe(18000);
    expect(sssSalaryCredit(90000)).toBe(35000);
    expect(sssContribution(17600)).toBe(2625);
  });

  it("PhilHealth is 5% within the floor and ceiling", () => {
    expect(philhealthContribution(8000)).toBe(500);
    expect(philhealthContribution(17600)).toBe(880);
    expect(philhealthContribution(150000)).toBe(5000);
  });

  it("Pag-IBIG is both shares, up to ₱400", () => {
    expect(pagibigContribution(17600)).toBe(400);
    expect(pagibigContribution(1200)).toBe(36);
  });

  it("only lists the ones you pay", () => {
    // ₱800 × 22 = ₱17,600 a month.
    expect(contributions({ ...settings, payPagibig: false })).toEqual([
      { key: "sss", name: "SSS contribution", amount: 2625, custom: false },
      { key: "philhealth", name: "PhilHealth contribution", amount: 880, custom: false },
    ]);
  });

  it("uses the amounts you entered over the calculated ones", () => {
    expect(contributions({ ...settings, sssAmount: 1125, pagibigAmount: 200 })).toEqual([
      { key: "sss", name: "SSS contribution", amount: 1125, custom: true },
      { key: "philhealth", name: "PhilHealth contribution", amount: 880, custom: false },
      { key: "pagibig", name: "Pag-IBIG contribution", amount: 200, custom: true },
    ]);
    // Turned off still means off.
    expect(
      contributions({ ...settings, sssAmount: 1125, paySss: false }).map((c) => c.key),
    ).toEqual(["philhealth", "pagibig"]);
  });

  it("isn't a bill when it's taken from your pay instead", () => {
    const taken = [{ kind: "sss" as const }, { kind: "other" as const }];
    expect(contributions(settings, taken).map((c) => c.key)).toEqual(["philhealth", "pagibig"]);
    // Removed from your pay: a bill again.
    expect(contributions(settings, []).map((c) => c.key)).toEqual(["sss", "philhealth", "pagibig"]);
  });
});

describe("8% income tax", () => {
  it("taxes gross above ₱250,000", () => {
    expect(taxOnGross(200000)).toBe(0);
    expect(taxOnGross(300000)).toBe(4000);
  });

  it("splits the year's tax across quarters", () => {
    // ₱1,500 a day: about ₱390k a year, so tax starts in Q3.
    const records: PayrollRecords = {
      settings: { ...settings, dailyRate: 1500 },
      days: [],
      overtime: [],
    };
    const q = taxPayments(records, 2026, "2026-01-01");
    expect(q.map((t) => t.key)).toEqual(["2026-Q1", "2026-Q2", "2026-Q3", "2026-Q4"]);
    expect(q[0].amount).toBe(0);
    expect(q[1].amount).toBe(0);
    expect(q[2].amount).toBeGreaterThan(0);
    const total = q.reduce((sum, t) => sum + t.amount, 0);
    expect(total).toBeCloseTo(taxOnGross(q[3].grossToDate), 2);
    expect(q[3].dueOn).toBe("2027-04-15");
  });

  it("lists the next four due dates", () => {
    const records: PayrollRecords = { settings, days: [], overtime: [] };
    expect(upcomingTaxPayments(records, "2026-11-04").map((t) => t.dueOn)).toEqual([
      "2026-11-15",
      "2027-04-15",
      "2027-05-15",
      "2027-08-15",
    ]);
  });
});

describe("pay that changes from a cutoff", () => {
  // ₱800 a day until a raise to ₱1,000 from the Nov 16 cutoff.
  const records: PayrollRecords = {
    settings,
    days: [],
    overtime: [],
    changes: [
      {
        from: "2026-11-16",
        dailyRate: 1000,
        hoursPerDay: 8,
        startTime: "08:30",
        overtimeRate: 1.25,
      },
    ],
  };

  it("uses the old pay before the change and the new one from it", () => {
    expect(settingsFor(records, "2026-11-15").dailyRate).toBe(800);
    expect(settingsFor(records, "2026-11-16")).toMatchObject({
      dailyRate: 1000,
      startTime: "08:30",
      overtimeRate: 1.25,
    });
    expect(settingsFor(records, "2027-03-02").dailyRate).toBe(1000);
    // The rest is the same for every cutoff.
    expect(settingsFor(records, "2026-11-20").paySss).toBe(true);
  });

  it("works out each cutoff with its own pay", () => {
    // Nov 1–15 and Nov 16–30, 2026: 10 and 11 weekdays.
    expect(payForCutoff(records, NOV_1, "2026-12-01").total).toBe(8000);
    expect(
      payForCutoff(records, { start: "2026-11-16", end: "2026-11-30" }, "2026-12-01").total,
    ).toBe(11000);
  });

  it("takes the latest change on or before the cutoff", () => {
    const two: PayrollRecords = {
      ...records,
      changes: [
        {
          from: "2027-01-01",
          dailyRate: 1200,
          hoursPerDay: 8,
          startTime: "08:00",
          overtimeRate: 1,
        },
        ...records.changes!,
      ],
    };
    expect(changeFor(two, "2026-12-31")?.from).toBe("2026-11-16");
    expect(changeFor(two, "2027-01-15")?.dailyRate).toBe(1200);
    expect(changeFor(two, "2026-11-01")).toBeNull();
  });

  it("tells when two rates are the same", () => {
    const noSss: PayrollSettings = { ...settings, paySss: false };
    expect(sameRate(rateOf(settings), rateOf(noSss))).toBe(true);
    expect(sameRate(rateOf(settings), records.changes![0])).toBe(false);
  });
});

describe("your own cutoff days: 3–17 and 18–2", () => {
  const days = [3, 18] as const;
  const paydays = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };

  it("finds the cutoff a day is in, across months", () => {
    expect(cutoffContaining("2026-11-11", days)).toEqual({
      start: "2026-11-03",
      end: "2026-11-17",
    });
    expect(cutoffContaining("2026-11-18", days)).toEqual({
      start: "2026-11-18",
      end: "2026-12-02",
    });
    expect(cutoffContaining("2026-11-02", days)).toEqual({
      start: "2026-10-18",
      end: "2026-11-02",
    });
    expect(cutoffContaining("2027-01-01", days)).toEqual({
      start: "2026-12-18",
      end: "2027-01-02",
    });
    expect(cutoffContaining("2027-02-20", days)).toEqual({
      start: "2027-02-18",
      end: "2027-03-02",
    });
  });

  it("keeps 1–15 and 16–end by default", () => {
    expect(cutoffContaining("2026-11-20")).toEqual({ start: "2026-11-16", end: "2026-11-30" });
    expect(cutoffContaining("2027-02-03")).toEqual({ start: "2027-02-01", end: "2027-02-15" });
    expect(cutoffFor("2026-11-30")).toEqual(NOV_1);
  });

  it("pays each on the first payday after it ends", () => {
    expect(paydayFor({ start: "2026-11-03", end: "2026-11-17" }, paydays)).toBe("2026-11-30");
    expect(paydayFor({ start: "2026-11-18", end: "2026-12-02" }, paydays)).toBe("2026-12-15");
    expect(cutoffFor("2026-11-30", days)).toEqual({ start: "2026-11-03", end: "2026-11-17" });
    expect(cutoffFor("2026-12-15", days)).toEqual({ start: "2026-11-18", end: "2026-12-02" });
  });

  it("steps and labels cutoffs", () => {
    const nov18 = { start: "2026-11-18", end: "2026-12-02" };
    expect(nextCutoff(nov18, days).start).toBe("2026-12-03");
    expect(previousCutoff(nov18, days).start).toBe("2026-11-03");
    expect(formatCutoff(nov18, "2026-11-11")).toBe("Nov 18 – Dec 2");
    expect(formatCutoff({ start: "2026-11-03", end: "2026-11-17" }, "2026-11-11")).toBe(
      "Nov 3 – 17",
    );
    expect(cutoffDaysText(days)).toBe("3–17 and 18–2");
    expect(cutoffDaysText(KINSENA)).toBe("1–15 and 16–end");
  });

  it("works out a payday from its own cutoff", () => {
    const records: PayrollRecords = {
      settings: { ...settings, cutoffDays: days },
      days: [],
      overtime: [],
    };
    // Nov 3–17, 2026: 11 weekdays at ₱800.
    expect(
      paydayAmounts(records, paydays, "2026-11-30", "2026-12-01", "2026-11-11")["2026-11-30"]
        .amount,
    ).toBe(8800);
    // Pay changes start with your cutoffs too.
    const raised = {
      ...records,
      changes: [
        {
          from: "2026-11-18",
          dailyRate: 1000,
          hoursPerDay: 8,
          startTime: "08:00",
          overtimeRate: 1,
        },
      ],
    };
    expect(settingsFor(raised, "2026-11-17").dailyRate).toBe(800);
    expect(settingsFor(raised, "2026-12-01").dailyRate).toBe(1000);
  });

  it("only accepts two different days from 1 to 28", () => {
    expect(isCutoffDays([3, 18])).toBe(true);
    expect(isCutoffDays([18, 3])).toBe(false);
    expect(isCutoffDays([3, 30])).toBe(false);
    expect(isCutoffDays([5, 5])).toBe(false);
  });
});

describe("cutoffs that follow your payday", () => {
  const weekly: PayrollRecords = {
    settings: { ...settings, frequency: "weekly" },
    days: [],
    overtime: [],
  };
  const monthly: PayrollRecords = {
    settings: { ...settings, frequency: "monthly" },
    days: [],
    overtime: [],
  };
  const fridays = { frequency: "weekly" as const, day1: 5, day2: null };

  it("makes weekly cutoffs from the day your week starts", () => {
    expect(cutoffRuleOf(weekly.settings)).toEqual({ every: "week", weekday: 1 });
    expect(cutoffContaining("2026-11-12", cutoffRuleOf(weekly.settings))).toEqual({
      start: "2026-11-09",
      end: "2026-11-15",
    });
    const fromSaturday = cutoffRuleOf({ ...weekly.settings, cutoffWeekday: 6 });
    expect(cutoffContaining("2026-11-12", fromSaturday)).toEqual({
      start: "2026-11-07",
      end: "2026-11-13",
    });
    expect(cutoffRuleText(fromSaturday)).toBe("Saturday to Friday");
    expect(typicalCutoffPay(weekly.settings)).toBe(4000);
  });

  it("makes monthly cutoffs from the day your month starts", () => {
    expect(cutoffContaining("2026-11-12", cutoffRuleOf(monthly.settings))).toEqual({
      start: "2026-11-01",
      end: "2026-11-30",
    });
    const fromFifth = cutoffRuleOf({ ...monthly.settings, cutoffMonthDay: 5 });
    expect(cutoffContaining("2026-11-03", fromFifth)).toEqual({
      start: "2026-10-05",
      end: "2026-11-04",
    });
    expect(cutoffRuleText(fromFifth)).toBe("the 5th to the 4th of the next month");
    expect(typicalCutoffPay(monthly.settings)).toBe(17600);
  });

  it("pays each Friday for the week before", () => {
    // Nov 13 pays Mon Nov 2 – Sun Nov 8: 5 weekdays.
    expect(cutoffsPaidOn("2026-11-13", fridays, cutoffRuleOf(weekly.settings))).toEqual([
      { start: "2026-11-02", end: "2026-11-08" },
    ]);
    expect(
      paydayAmounts(weekly, fridays, "2026-11-13", "2026-11-14", "2026-11-12")["2026-11-13"].amount,
    ).toBe(4000);
  });

  it("pays two weeks when only every other Friday pays", () => {
    const firstAndThird = { ...fridays, weeks: [1, 3] };
    expect(cutoffsPaidOn("2026-11-20", firstAndThird, cutoffRuleOf(weekly.settings))).toEqual([
      { start: "2026-11-02", end: "2026-11-08" },
      { start: "2026-11-09", end: "2026-11-15" },
    ]);
    expect(
      paydayAmounts(weekly, firstAndThird, "2026-11-20", "2026-11-21", "2026-11-12")["2026-11-20"]
        .amount,
    ).toBe(8000);
  });

  it("pays monthly for the month before", () => {
    // Oct 2026 has 22 weekdays.
    const on15th = { frequency: "monthly" as const, day1: 15, day2: null };
    expect(
      paydayAmounts(monthly, on15th, "2026-11-15", "2026-11-16", "2026-11-12")["2026-11-15"].amount,
    ).toBe(17600);
  });

  it("counts every weekly cutoff of the year once for tax", () => {
    // 52 weeks start on a Monday in 2026, 5 days each.
    const annual = taxPayments(weekly, 2026, "2026-11-12").at(-1)!;
    expect(annual.grossToDate).toBe(52 * 4000);
  });
});

describe("your own setup: per day, paid the 15th and 30th, cutoffs 3–17 and 18–2", () => {
  const rate = { ...settings, dailyRate: 900.36, cutoffDays: [3, 18] as const };
  const paydays = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };
  const records: PayrollRecords = { settings: rate, days: [], overtime: [] };

  it("pays 3–17 on the 30th and 18–2 on the 15th", () => {
    const amounts = paydayAmounts(records, paydays, "2026-11-15", "2026-12-16", "2026-11-13");
    expect(amounts["2026-11-15"].amount).toBe(9903.96); // Oct 18 – Nov 2: 11 days
    expect(amounts["2026-11-30"].amount).toBe(9903.96); // Nov 3 – 17: 11 days
    expect(amounts["2026-12-15"].amount).toBe(9903.96); // Nov 18 – Dec 2: 11 days
  });

  it("moves the next cutoff to meet one that ended early", () => {
    const moved = {
      ...rate,
      cutoffChanges: [
        { usual: "2026-11-03", start: "2026-11-03", end: "2026-11-16", paidOn: null },
      ],
    };
    const rule = cutoffRuleOf(moved);
    expect(cutoffContaining("2026-11-10", rule)).toEqual({
      start: "2026-11-03",
      end: "2026-11-16",
    });
    expect(cutoffContaining("2026-11-17", rule)).toEqual({
      start: "2026-11-17",
      end: "2026-12-02",
    });
    expect(previousCutoff({ start: "2026-11-03", end: "2026-11-16" }, rule)).toEqual({
      start: "2026-10-18",
      end: "2026-11-02",
    });
    // After that, back to the usual 3–17.
    expect(cutoffContaining("2026-12-10", rule)).toEqual({
      start: "2026-12-03",
      end: "2026-12-17",
    });
    expect(usualFor({ start: "2026-11-17", end: "2026-12-02" }, rule)).toEqual({
      start: "2026-11-18",
      end: "2026-12-02",
    });
    const amounts = paydayAmounts(
      { ...records, settings: moved },
      paydays,
      "2026-11-30",
      "2026-12-16",
      "2026-11-13",
    );
    expect(amounts["2026-11-30"].amount).toBe(9003.6); // 10 days
    expect(amounts["2026-12-15"].amount).toBe(10804.32); // Nov 17 – Dec 2: 12 days
  });

  it("pays a cutoff on the day its payday moved to", () => {
    const moved = {
      ...rate,
      cutoffChanges: [
        { usual: "2026-11-03", start: "2026-11-03", end: "2026-11-17", paidOn: "2026-11-27" },
      ],
    };
    const amounts = paydayAmounts(
      { ...records, settings: moved },
      paydays,
      "2026-11-30",
      "2026-12-01",
      "2026-11-13",
    );
    expect(amounts["2026-11-30"]).toEqual({
      amount: 9903.96,
      estimate: true,
      paidOn: "2026-11-27",
    });
    expect(
      paydayFor({ start: "2026-11-03", end: "2026-11-17" }, paydays, cutoffRuleOf(moved)),
    ).toBe("2026-11-27");
  });

  it("turns away a change that leaves a neighbour no days", () => {
    const rule = cutoffRuleOf(rate);
    const change = (start: string, end: string) => ({
      usual: "2026-11-03",
      start,
      end,
      paidOn: null,
    });
    expect(cutoffChangeProblem(change("2026-11-03", "2026-11-16"), rule, "2026-11-13")).toBeNull();
    expect(cutoffChangeProblem(change("2026-11-03", "2026-12-02"), rule, "2026-11-13")).toMatch(
      /after needs a day/,
    );
    expect(cutoffChangeProblem(change("2026-10-18", "2026-11-17"), rule, "2026-11-13")).toMatch(
      /before needs a day/,
    );
    expect(cutoffChangeProblem(change("2026-11-04", "2026-11-03"), rule, "2026-11-13")).toMatch(
      /can't end before/,
    );
  });
});

describe("a monthly rate, and weekends", () => {
  const monthly: PayrollSettings = { ...settings, dailyRate: 900.36, monthlyPay: 19808 };
  const nov1: Period = { start: "2026-11-01", end: "2026-11-15" };

  it("pays half of it twice a month, less each work day missed", () => {
    const days = daysFor(nov1, new Map(), null, monthly).map((d) =>
      d.date === "2026-11-05" ? { ...d, status: "leave" as const, leaveType: "sick" as const } : d,
    );
    const pay = cutoffPay(monthly, days, [], 0.5);
    expect(pay.basePay).toBe(9904);
    expect(pay.missedDays).toBe(1);
    expect(pay.total).toBe(9003.64);
    expect(typicalCutoffPay({ ...monthly, frequency: "twice_monthly" })).toBe(9904);
  });

  it("counts a regular Saturday as a work day", () => {
    const withSaturdays = { ...settings, dailyRate: 900.36, saturday: "regular" as const };
    const pay = cutoffPay(withSaturdays, daysFor(nov1, new Map(), null, withSaturdays), []);
    // Nov 2–6, 7, 9–13, 14: 12 days.
    expect(pay.workedDays).toBe(12);
    expect(pay.basePay).toBe(10804.32);
  });

  it("pays an overtime Saturday only for its hours", () => {
    const overtimeSaturdays = {
      ...settings,
      dailyRate: 900.36,
      overtimeRate: 1.25,
      saturday: "overtime" as const,
    };
    const days = daysFor(nov1, new Map(), null, overtimeSaturdays).map((d) =>
      d.date === "2026-11-07" ? { ...d, status: "worked" as const } : d,
    );
    const pay = cutoffPay(overtimeSaturdays, days, [
      { date: "2026-11-07", start: "08:00", end: "12:00" },
    ]);
    expect(pay.workedDays).toBe(10);
    expect(pay.overtimePay).toBe(562.73);
  });
});

describe("paid every work day", () => {
  const daily: PayrollRecords = {
    settings: { ...settings, dailyRate: 900.36, frequency: "daily" },
    days: [],
    overtime: [],
  };
  const weekdays = { frequency: "daily" as const, day1: 1, day2: null, weekdays: [1, 2, 3, 4, 5] };

  it("pays each day on that day, and the weekend with Monday", () => {
    const rule = cutoffRuleOf(daily.settings);
    expect(cutoffsPaidOn("2026-11-17", weekdays, rule)).toEqual([
      { start: "2026-11-17", end: "2026-11-17" },
    ]);
    expect(cutoffsPaidOn("2026-11-16", weekdays, rule).map((c) => c.start)).toEqual([
      "2026-11-14",
      "2026-11-15",
      "2026-11-16",
    ]);
    const amounts = paydayAmounts(daily, weekdays, "2026-11-16", "2026-11-21", "2026-11-13");
    expect(Object.values(amounts).map((a) => a.amount)).toEqual([
      900.36, 900.36, 900.36, 900.36, 900.36,
    ]);
    expect(typicalCutoffPay(daily.settings)).toBe(900.36);
  });

  it("shows and saves a week at a time", () => {
    expect(cutoffContaining("2026-11-18", pageRule(cutoffRuleOf(daily.settings)))).toEqual({
      start: "2026-11-16",
      end: "2026-11-22",
    });
  });
});

describe("what an employer takes", () => {
  const monthly = (pay: number): PayrollSettings => ({ ...settings, monthlyPay: pay });
  const amounts = (pay: number, employment: "government" | "private") =>
    resolveDeductions(
      monthly(pay),
      defaultDeductions(employment).map((d, i) => ({ ...d, id: String(i) })),
    ).map((d) => [d.name, d.amount, d.estimated]);

  it("estimates a government employee's GSIS, PhilHealth, Pag-IBIG and tax", () => {
    // ₱30,000: GSIS 9%, PhilHealth 2.5%, Pag-IBIG capped at ₱200; tax on the ₱26,350 left.
    expect(amounts(30000, "government")).toEqual([
      ["GSIS", 2700, true],
      ["PhilHealth", 750, true],
      ["Pag-IBIG", 200, true],
      ["Withholding tax", 827.5, true],
    ]);
  });

  it("estimates a private employee's SSS, PhilHealth, Pag-IBIG and tax", () => {
    expect(amounts(30000, "private")).toEqual([
      ["SSS", 1500, true],
      ["PhilHealth", 750, true],
      ["Pag-IBIG", 200, true],
      ["Withholding tax", 1007.5, true],
    ]);
    // ₱15,000: under ₱250,000 a year after contributions, so no tax.
    expect(amounts(15000, "private").at(-1)).toEqual(["Withholding tax", 0, true]);
  });

  it("caps PhilHealth at ₱100,000 and goes up the tax brackets", () => {
    expect(amounts(120000, "government")).toEqual([
      ["GSIS", 10800, true],
      ["PhilHealth", 2500, true],
      ["Pag-IBIG", 200, true],
      ["Withholding tax", 18500, true],
    ]);
  });

  it("uses the floors for low pay", () => {
    expect(employeeShare("philhealth", 8000)).toBe(250);
    expect(employeeShare("pagibig", 1500)).toBe(15);
    expect(employeeShare("sss", 3000)).toBe(250);
    expect(withholdingTax(20000, 0)).toBe(0);
  });

  it("keeps amounts you typed and works tax out from them", () => {
    const [gsis, tax] = resolveDeductions(monthly(30000), [
      { id: "g", kind: "gsis", name: "GSIS", amount: 3000 },
      { id: "t", kind: "tax", name: "Withholding tax", amount: null },
    ]);
    expect(gsis).toMatchObject({ amount: 3000 });
    expect(gsis.estimated).toBeUndefined();
    // ₱27,000 left × 12 = ₱324,000: 15% of the ₱74,000 over ₱250,000, a month.
    expect(tax).toMatchObject({ amount: 925, estimated: true });
  });

  it("has nothing to take for the self-employed or daily-paid", () => {
    expect(defaultDeductions("self")).toEqual([]);
    expect(defaultDeductions("none")).toEqual([]);
  });

  const kinsenas = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };

  it("splits an each-payday deduction over the month, adding up to it", () => {
    const tax = [{ id: "t", name: "Withholding tax", amount: 100.01, taken: "each" as const }];
    const first = deductionsOn("2026-11-15", kinsenas, tax);
    const second = deductionsOn("2026-11-30", kinsenas, tax);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(Math.round((first[0].amount + second[0].amount) * 100)).toBe(10001);
  });

  it("takes a salary loan's payment off the last payday of its month only", () => {
    const loan = [{ paymentId: "p3", name: "GSIS MPL · 3 of 24", amount: 2000, month: "2026-11" }];
    expect(deductionsOn("2026-11-15", kinsenas, [], loan)).toEqual([]);
    expect(deductionsOn("2026-11-30", kinsenas, [], loan)).toEqual([
      { id: "loan-p3", name: "GSIS MPL · 3 of 24", amount: 2000, loanPaymentId: "p3" },
    ]);
    expect(deductionsOn("2026-12-30", kinsenas, [], loan)).toEqual([]);
  });

  it("lists contributions first, then tax, then the rest, then salary loans", () => {
    const saved = [
      { id: "u", name: "Union dues", amount: 100, kind: "other" as const },
      { id: "t", name: "Withholding tax", amount: 300, kind: "tax" as const },
      { id: "s", name: "SSS", amount: 750, kind: "sss" as const },
      { id: "p", name: "Pag-IBIG", amount: 400, kind: "pagibig" as const },
    ];
    const loan = [{ paymentId: "p3", name: "SSS salary loan", amount: 1000, month: "2026-11" }];
    expect(deductionsOn("2026-11-30", kinsenas, saved, loan).map((d) => d.name)).toEqual([
      "SSS",
      "Pag-IBIG",
      "Withholding tax",
      "Union dues",
      "SSS salary loan",
    ]);
  });
});

describe("salary loans", () => {
  const plan = (payBy: "wallet" | "salary", personId: string | null = null) => ({
    name: "GSIS MPL",
    months: 24,
    personId,
    payBy,
    payments: [
      { id: "p2", seq: 2, dueOn: "2026-10-15", amount: 2000, transactionId: "t2" },
      { id: "p3", seq: 3, dueOn: "2026-11-15", amount: 2000, transactionId: null },
      { id: "p4", seq: 4, dueOn: "2026-12-15", amount: 2000, transactionId: null },
    ],
  });

  it("lists the unpaid payments of loans taken from your pay, by month", () => {
    expect(salaryLoansOf([plan("salary")])).toEqual([
      { paymentId: "p3", name: "GSIS MPL · 3 of 24", amount: 2000, month: "2026-11" },
      { paymentId: "p4", name: "GSIS MPL · 4 of 24", amount: 2000, month: "2026-12" },
    ]);
  });

  it("leaves out loans paid from a wallet and someone else's", () => {
    expect(salaryLoansOf([plan("wallet"), plan("salary", "tita")])).toEqual([]);
  });

  it("comes off the payday, so the forecast doesn't count it again", () => {
    const amounts = paydayAmounts(
      {
        settings: { ...settings, monthlyPay: 26000 },
        days: [],
        overtime: [],
        salaryLoans: salaryLoansOf([plan("salary")]),
      },
      { frequency: "twice_monthly", day1: 15, day2: 30 },
      "2026-11-01",
      "2026-12-01",
      "2026-11-01",
    );
    expect(amounts["2026-11-15"].amount).toBe(13000);
    expect(amounts["2026-11-30"]).toMatchObject({ amount: 11000, gross: 13000 });
  });
});

describe("every kind of pay", () => {
  // The amounts on a government payslip paid by the week, with nobody's details.
  const taken = [
    { id: "g", name: "GSIS", kind: "gsis" as const, amount: 1882.26, taken: "each" as const },
    { id: "p", name: "PhilHealth", kind: "philhealth" as const, amount: 522.85 },
    { id: "i", name: "Pag-IBIG", kind: "pagibig" as const, amount: 418.28 },
    { id: "f", name: "Provident Fund", kind: "other" as const, amount: 209.14 },
  ].map((d) => ({ ...d, taken: "each" as const }));
  const salaried = (frequency: "weekly" | "twice_monthly" | "monthly"): PayrollRecords => ({
    settings: {
      ...settings,
      monthlyPay: 20914,
      dailyRate: 950.64,
      overtimeRate: 1.25,
      frequency,
      employment: "government",
      allowance: 2000,
    },
    days: [],
    overtime: [],
    deductions: taken,
  });
  const fridays = { frequency: "weekly" as const, day1: 5, day2: null };
  const kinsenas = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };
  const list = (
    records: PayrollRecords,
    schedule: Parameters<typeof paydayAmounts>[1],
    from: string,
    until: string,
  ) =>
    Object.values(paydayAmounts(records, schedule, from, until, "2026-12-24")).map((a) => a.amount);
  const total = (amounts: number[]) =>
    Math.round(amounts.reduce((sum, a) => sum + a, 0) * 100) / 100;

  it("matches the payslip in a month with 4 paydays", () => {
    expect(list(salaried("weekly"), fridays, "2027-02-01", "2027-03-01")).toEqual([
      6470, 4471.47, 4470, 4470,
    ]);
  });

  it("divides by 5 in a month with 5 paydays, to the same total", () => {
    const january = list(salaried("weekly"), fridays, "2027-01-01", "2027-02-01");
    expect(january).toEqual([5576, 3577.47, 3576, 3576, 3576]);
    expect(total(january)).toBe(19881.47);
  });

  it("says how each week is worked out: gross − taken + PERA = net", () => {
    const amounts = paydayAmounts(
      salaried("weekly"),
      fridays,
      "2027-02-01",
      "2027-03-01",
      "2026-12-24",
    );
    for (const a of Object.values(amounts)) {
      const off = total(a.deductions!.map((d) => d.amount));
      expect(total([a.gross!, -off, a.allowance?.amount ?? 0])).toBe(a.amount);
      expect(a.share).toBe(true);
    }
    expect(amounts["2027-02-05"].allowance).toEqual({ name: "PERA", amount: 2000 });
    expect(amounts["2027-02-12"].allowance).toBeUndefined();
    expect(total(Object.values(amounts).map((a) => a.gross!))).toBe(20914);
  });

  it("takes a missed day off the week that pays for it", () => {
    const records = salaried("weekly");
    // Wednesday Feb 3 is in the week paid on Feb 12.
    records.days = [
      { date: "2027-02-03", status: "leave", leaveType: "sick", note: null, timeIn: null },
    ];
    expect(list(records, fridays, "2027-02-01", "2027-03-01")).toEqual([6470, 3520.83, 4470, 4470]);
    records.days = [{ ...records.days[0], paid: true }];
    expect(list(records, fridays, "2027-02-01", "2027-03-01")[1]).toBe(4471.47);
  });

  it("splits a monthly salary in half twice a month, PERA on the first", () => {
    expect(list(salaried("twice_monthly"), kinsenas, "2027-03-01", "2027-04-01")).toEqual([
      10940.73, 8940.74,
    ]);
  });

  it("pays it all at once by the month", () => {
    const monthly = { frequency: "monthly" as const, day1: 30, day2: null };
    expect(list(salaried("monthly"), monthly, "2027-03-01", "2027-04-01")).toEqual([19881.47]);
  });

  it("takes absences and lates off, and adds overtime", () => {
    const records = salaried("twice_monthly");
    records.days = [
      { date: "2027-02-17", status: "off", leaveType: null, note: null, timeIn: null },
      { date: "2027-02-18", status: "worked", leaveType: null, note: null, timeIn: "08:30" },
    ];
    records.overtime = [{ date: "2027-02-19", start: "17:00", end: "19:00" }];
    expect(list(records, kinsenas, "2027-03-15", "2027-03-16")).toEqual([10227.75]);
  });

  it("pays per day worked, deductions split over the paydays", () => {
    const perDay: PayrollRecords = {
      settings: { ...settings, dailyRate: 620, frequency: "twice_monthly", employment: "private" },
      days: [],
      overtime: [],
      deductions: [{ id: "s", name: "SSS", kind: "sss", amount: 1216, taken: "each" }],
    };
    // 9 work days Feb 16–28, then 11 in Mar 1–15.
    expect(list(perDay, kinsenas, "2027-03-01", "2027-04-01")).toEqual([4972, 6212]);
    // Paid leave still gets the day's pay.
    perDay.days = [
      { date: "2027-02-17", status: "leave", leaveType: "sick", note: null, timeIn: null },
    ];
    expect(list(perDay, kinsenas, "2027-03-15", "2027-03-16")).toEqual([4352]);
    perDay.days[0].paid = true;
    expect(list(perDay, kinsenas, "2027-03-15", "2027-03-16")).toEqual([4972]);
  });

  it("spreads deductions over every work day paid daily", () => {
    const daily: PayrollRecords = {
      settings: { ...settings, dailyRate: 620, frequency: "daily", employment: "private" },
      days: [],
      overtime: [],
      deductions: [{ id: "s", name: "SSS", kind: "sss", amount: 1216, taken: "each" }],
    };
    const everyWorkDay = {
      frequency: "daily" as const,
      day1: 1,
      day2: null,
      weekdays: [1, 2, 3, 4, 5],
    };
    const march = list(daily, everyWorkDay, "2027-03-01", "2027-04-01");
    expect(march).toHaveLength(23);
    expect(march[0]).toBe(567.13);
    expect(total(march)).toBe(23 * 620 - 1216);
  });

  it("uses the amounts you typed for a month, and only that month", () => {
    const records = salaried("weekly");
    records.months = { "2027-01": [5576, 3577.47, 3076, 3576, 0], "2027-02": null };
    expect(list(records, fridays, "2027-01-01", "2027-02-01")).toEqual([
      5576, 3577.47, 3076, 3576, 0,
    ]);
    expect(list(records, fridays, "2027-02-01", "2027-03-01")[0]).toBe(6470);
    // Typed for 5 paydays, but the payday moved to a weekday with 4: Pong's again.
    const mondays = { ...fridays, day1: 1 };
    expect(list(records, mondays, "2027-01-01", "2027-02-01")).toEqual([6470, 4471.47, 4470, 4470]);
  });

  it("still pays a salary loan from an amount you typed", () => {
    const records = salaried("weekly");
    records.months = { "2027-02": [6470, 4471.47, 4470, 3000] };
    records.salaryLoans = [{ paymentId: "p1", name: "MPL", amount: 1470, month: "2027-02" }];
    const last = paydayAmounts(records, fridays, "2027-02-26", "2027-02-27", "2026-12-24");
    expect(last["2027-02-26"]).toMatchObject({ amount: 3000, gross: 4470, edited: true });
    expect(last["2027-02-26"].deductions).toHaveLength(1);
  });

  it("leaves out pay from before you started, on a monthly salary", () => {
    const records = salaried("twice_monthly");
    records.settings.startedOn = "2027-02-22";
    records.settings.allowance = 0;
    records.deductions = [];
    // Feb 1–15 was all before; Feb 16–28 is missing its first 4 work days.
    expect(list(records, kinsenas, "2027-02-28", "2027-03-16")).toEqual([0, 6654.44]);
  });

  it("names each payday", () => {
    const names = (schedule: Parameters<typeof paydayLabel>[1]) =>
      paydaysIn("2027-01", schedule).map((d) => paydayLabel(d, schedule));
    expect(names(fridays)).toEqual(["Week 1", "Week 2", "Week 3", "Week 4", "Week 5"]);
    expect(names(kinsenas)).toEqual(["1st payday", "2nd payday"]);
    expect(names({ frequency: "monthly", day1: 30, day2: null })).toEqual(["Payday"]);
    expect(names({ frequency: "daily", day1: 1, day2: null, weekdays: [1] })[0]).toBe("Mon");
  });

  describe("how a month is worked out", () => {
    const sum = (
      records: PayrollRecords,
      schedule: Parameters<typeof paydaysIn>[1],
      month: string,
    ) => paySummary(records, schedule, paydaysIn(month, schedule), "2026-12-24");

    it("weekly: the salary − what's taken, ÷ the paydays, + PERA", () => {
      expect(sum(salaried("weekly"), fridays, "2027-01")).toEqual({
        salary: 20914,
        days: 25,
        dailyRate: 950.64,
        base: expect.any(Number),
        missed: 0,
        extra: 0,
        taken: 3032.53,
        allowance: 2000,
        paydays: 5,
        each: 3576,
      });
      // Something off one payday only: no usual week to show.
      const records = salaried("weekly");
      records.deductions = [...records.deductions!, { id: "u", name: "Union", amount: 100 }];
      expect(sum(records, fridays, "2027-01")).toMatchObject({ taken: 3132.53, each: null });
    });

    it("twice a month: the whole salary, absences and overtime on their own", () => {
      const records = salaried("twice_monthly");
      records.days = [
        { date: "2027-02-17", status: "off", leaveType: null, note: null, timeIn: null },
        { date: "2027-02-18", status: "worked", leaveType: null, note: null, timeIn: "08:30" },
        { date: "2027-02-20", status: "worked", leaveType: null, note: null, timeIn: null },
      ];
      records.overtime = [{ date: "2027-02-19", start: "17:00", end: "19:00" }];
      expect(sum(records, kinsenas, "2027-03")).toMatchObject({
        salary: 20914,
        missed: 1010.06,
        extra: 1247.72,
        taken: 3032.53,
        allowance: 2000,
        each: null,
      });
    });

    it("per day: the days and the rate, unless it changed", () => {
      const perDay: PayrollRecords = {
        settings: { ...settings, dailyRate: 620, frequency: "twice_monthly" },
        days: [],
        overtime: [],
      };
      expect(sum(perDay, kinsenas, "2027-03")).toMatchObject({
        salary: null,
        days: 20,
        dailyRate: 620,
        base: 12400,
      });
      perDay.changes = [{ ...settings, dailyRate: 700, from: "2027-03-01" }];
      expect(sum(perDay, kinsenas, "2027-03")).toMatchObject({ dailyRate: null, base: 13280 });
    });

    it("has nothing to explain for a month you typed, or no paydays", () => {
      const records = salaried("weekly");
      records.months = { "2027-02": [1, 2, 3, 4] };
      expect(sum(records, fridays, "2027-02")).toBeNull();
      expect(paySummary(records, fridays, [], "2026-12-24")).toBeNull();
    });
  });

  it("asks about a weekly month from 3 days before its first payday, once", () => {
    const records: PayrollRecords = { ...salaried("weekly"), months: {} };
    expect(monthToCheck(records, fridays, "2026-12-28")).toBeNull();
    expect(monthToCheck(records, fridays, "2026-12-29")).toEqual({
      month: "2027-01",
      paydays: ["2027-01-01", "2027-01-08", "2027-01-15", "2027-01-22", "2027-01-29"],
    });
    expect(monthToCheck(records, fridays, "2027-01-02")).toBeNull();
    expect(monthToCheck({ ...records, months: { "2027-01": null } }, fridays, "2027-01-01")).toBe(
      null,
    );
    // Before migration 0035 there's nowhere to keep the answer.
    expect(monthToCheck(salaried("weekly"), fridays, "2027-01-01")).toBeNull();
    // Only for a salary paid by the week: per day and twice a month follow your days.
    expect(
      monthToCheck({ ...salaried("twice_monthly"), months: {} }, kinsenas, "2027-01-15"),
    ).toBeNull();
    const perDay: PayrollRecords = { ...salaried("weekly"), months: {} };
    perDay.settings.monthlyPay = null;
    expect(monthToCheck(perDay, fridays, "2027-01-01")).toBeNull();
  });
});
