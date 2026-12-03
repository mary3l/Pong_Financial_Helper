import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/dates";
import type { ForecastItem } from "@/lib/forecast";
import {
  affordVerdict,
  buildPaymentPlan,
  planToday,
  PLAN_FLOOR,
  WORKER_RULES,
} from "@/lib/payment-plan";
import { pushReminders } from "@/lib/push-reminders";
import {
  STUDENT_FLOOR,
  WORKER_MODE,
  allowanceDateProblem,
  planRulesFor,
  studentModeOf,
  upcomingAllowance,
} from "@/lib/student";

// Thursday, Dec 3 2026.
const today = "2026-12-03";
const day = (n: number) => addDays(today, n);

function bill(dueIn: number, amount: number, name = "bill"): ForecastItem {
  return {
    key: `bill|${name}|${dueIn}`,
    kind: "bill",
    flow: "out",
    id: name,
    name,
    amount,
    dueOn: day(dueIn),
    accountId: null,
    category: null,
    estimate: false,
    transactionId: null,
  };
}

const student = (nextAllowanceOn: string | null) => ({ student: true, nextAllowanceOn });

describe("studentModeOf", () => {
  it("reads student mode and the next allowance from user metadata", () => {
    expect(studentModeOf({ student: true, next_allowance_on: "2026-12-10" })).toEqual(
      student("2026-12-10"),
    );
  });

  it("is a worker without the flag, or with anything but true", () => {
    expect(studentModeOf(undefined)).toEqual(WORKER_MODE);
    expect(studentModeOf({ student: "yes", next_allowance_on: "2026-12-10" })).toEqual(WORKER_MODE);
  });

  it("drops a date that isn't one", () => {
    expect(studentModeOf({ student: true, next_allowance_on: "soon" })).toEqual(student(null));
  });
});

describe("upcomingAllowance and planRulesFor", () => {
  it("plans a student until the next allowance, keeping ₱500", () => {
    const mode = student(day(7));
    expect(upcomingAllowance(mode, today)).toBe(day(7));
    expect(planRulesFor(mode, today)).toEqual({ floor: STUDENT_FLOOR, endsOn: day(7) });
  });

  it("falls back to the whole plan once the allowance day comes, still keeping ₱500", () => {
    for (const date of [today, day(-2)]) {
      expect(upcomingAllowance(student(date), today)).toBeNull();
      expect(planRulesFor(student(date), today)).toEqual({ floor: STUDENT_FLOOR, endsOn: null });
    }
    expect(planRulesFor(student(null), today)).toEqual({ floor: STUDENT_FLOOR, endsOn: null });
  });

  it("leaves workers as they were", () => {
    expect(planRulesFor(WORKER_MODE, today)).toBe(WORKER_RULES);
    expect(WORKER_RULES.floor).toBe(PLAN_FLOOR);
  });
});

describe("allowanceDateProblem", () => {
  it.each([
    ["not a date", "Dec 10", "Pick a date."],
    ["today", today, "Pick a day after today."],
    ["the past", day(-1), "Pick a day after today."],
    ["more than a year off", day(400), "Pick a day within a year."],
  ])("rejects %s", (_, value, problem) => {
    expect(allowanceDateProblem(value, today)).toBe(problem);
  });

  it("takes tomorrow", () => {
    expect(allowanceDateProblem(day(1), today)).toBeNull();
  });
});

describe("the payment plan in student mode", () => {
  // ₱3,000 now, a ₱600 school project on Dec 6, allowance on Dec 10.
  const rules = planRulesFor(student(day(7)), today);
  const project = bill(3, 600, "School project");

  it("spreads what's above ₱500, less bills, over the days until the allowance", () => {
    const plan = buildPaymentPlan({ start: 3000, items: [project], today, rules });
    // (3,000 − 600 − 500) ÷ 7 = 271.43, rounded down to ₱270.
    expect(plan.perDay).toBe(270);
    expect(plan.segments).toEqual([{ from: today, until: day(7), perDay: 270 }]);
    expect(plan.floor).toBe(STUDENT_FLOOR);
    expect(plan.short).toBe(false);
  });

  it("leaves a bill after the allowance for that allowance, but still shows it", () => {
    const tuition = bill(33, 8000, "Tuition");
    const plan = buildPaymentPlan({ start: 3000, items: [project, tuition], today, rules });
    expect(plan.perDay).toBe(270);
    expect(plan.short).toBe(false);
    // Nothing is spent after Dec 10: ₱510 stays until tuition takes it under.
    expect(plan.days[6].balance).toBe(510);
    expect(plan.days[20].balance).toBe(510);
    expect(plan.days[33].balance).toBe(-7490);
  });

  it("works out a worker's plan as before", () => {
    const plan = buildPaymentPlan({ start: 3000, items: [project], today, days: 7 });
    // (3,000 − 600 − 1,000) ÷ 7 = 200.
    expect(plan.perDay).toBe(200);
    expect(plan.floor).toBe(PLAN_FLOOR);
  });

  it("ends the week's pool at an allowance that comes before Monday", () => {
    // Allowance on Saturday: two days to go.
    const saturday = planRulesFor(student(day(2)), today);
    const { week, plan } = planToday({
      inWallets: 1500,
      cash: 0,
      items: [],
      today,
      rules: saturday,
    });
    expect(plan.perDay).toBe(500);
    expect(week.until).toBe(day(2));
    expect(week.daysLeft).toBe(2);
    expect(week.morningPace).toBe(500);
  });

  it("says to wait until the allowance when a buy doesn't fit now", () => {
    const verdict = affordVerdict({
      start: 3000,
      items: [project],
      purchase: { name: "Shoes", amount: 2500, first: today, months: 1 },
      today,
      nextPayday: day(7),
      rules,
    });
    expect(verdict.tone).toBe("wait");
    expect(verdict.title).toBe("Wait until allowance");
    expect(verdict.waitUntil).toBe(day(7));
    expect(verdict.floor).toBe(STUDENT_FLOOR);
  });

  it("checks a buy after the allowance against the money you have now", () => {
    const later = (amount: number) =>
      affordVerdict({
        start: 3000,
        items: [project],
        purchase: { name: "Shoes", amount, first: day(17), months: 1 },
        today,
        nextPayday: day(7),
        rules,
      });
    expect(later(2000).tone).toBe("no");
    expect(later(300).tone).not.toBe("no");
  });
});

describe("pushReminders in student mode", () => {
  it("reminds you on the allowance day", () => {
    const reminders = pushReminders([], today, day(7));
    expect(reminders).toContainEqual({
      send_on: day(7),
      kind: "payday",
      source: `allowance|${day(7)}`,
      title: "Allowance today",
      body: "Log it and set the next one",
      url: "/settings/allowance",
    });
  });

  it("sends none without one", () => {
    expect(pushReminders([], today).some((r) => r.source.startsWith("allowance"))).toBe(false);
  });
});
