import { describe, expect, it } from "vitest";
import type { ForecastItem } from "./forecast";
import { PUSH_DAYS, pushReminders } from "./push-reminders";

const TODAY = "2026-12-01";

function item(over: Partial<ForecastItem>): ForecastItem {
  return {
    key: over.key ?? `${over.kind}|${over.id}|${over.dueOn}`,
    kind: "bill",
    flow: "out",
    id: "r1",
    name: "Meralco",
    amount: 2450,
    dueOn: "2026-12-05",
    accountId: null,
    category: null,
    estimate: false,
    transactionId: null,
    ...over,
  };
}

const withoutNudge = (items: ForecastItem[]) =>
  pushReminders(items, TODAY).filter((r) => r.kind !== "nudge");

describe("pushReminders", () => {
  it("reminds the day before and on the day a bill is due (the worked example)", () => {
    expect(withoutNudge([item({})])).toEqual([
      {
        send_on: "2026-12-04",
        kind: "bill",
        source: "bill|2026-12-05|tomorrow",
        title: "Meralco due tomorrow",
        body: "₱2,450",
        url: "/plan/payments",
      },
      {
        send_on: "2026-12-05",
        kind: "bill",
        source: "bill|2026-12-05|today",
        title: "Meralco due today",
        body: "₱2,450",
        url: "/plan/payments",
      },
    ]);
  });

  it("leaves out anything already paid", () => {
    expect(withoutNudge([item({ transactionId: "t1" })])).toEqual([]);
  });

  it("puts several bills on one day into one notification", () => {
    const due = withoutNudge([
      item({ id: "a", name: "Rent", amount: 8000 }),
      item({ id: "b", kind: "installment", name: "SPayLater", amount: 1200.5 }),
    ]).filter((r) => r.send_on === "2026-12-05");
    expect(due).toEqual([
      expect.objectContaining({ title: "2 payments due today", body: "₱9,200.50" }),
    ]);
  });

  it("says About for amounts that change, and for a bill without an amount", () => {
    expect(withoutNudge([item({ estimate: true })])[0].body).toBe("About ₱2,450");
    expect(withoutNudge([item({ amount: null })])[0].body).toBe("");
  });

  it("skips the day-before reminder when that day has passed", () => {
    const sends = withoutNudge([item({ dueOn: TODAY })]);
    expect(sends.map((r) => r.source)).toEqual([`bill|${TODAY}|today`]);
  });

  it("leaves out late items and ones past the window", () => {
    expect(withoutNudge([item({ kind: "planned", dueOn: "2026-11-20" })])).toEqual([]);
    expect(withoutNudge([item({ dueOn: "2027-01-15" })])).toEqual([]);
  });

  it("doesn't count income or savings as bills", () => {
    expect(withoutNudge([item({ kind: "income", flow: "in" })])).toEqual([]);
    expect(withoutNudge([item({ setAsideTo: "w2" })])).toEqual([]);
  });

  it("sends payday on the day, with what goes into savings", () => {
    const sends = withoutNudge([
      item({
        kind: "payday",
        flow: "in",
        id: "p",
        name: "Pay",
        amount: 18500,
        estimate: true,
        dueOn: "2026-12-15",
      }),
      item({
        id: "s",
        name: "Emergency fund",
        amount: 2000,
        dueOn: "2026-12-15",
        setAsideTo: "w2",
      }),
    ]);
    expect(sends).toEqual([
      {
        send_on: "2026-12-15",
        kind: "payday",
        source: "payday|2026-12-15",
        title: "Did your pay come in?",
        body: "About ₱18,500 · ₱2,000 to savings",
        url: "/",
      },
    ]);
  });

  it("skips a payday already received", () => {
    expect(
      withoutNudge([item({ kind: "payday", flow: "in", dueOn: "2026-12-15", transactionId: "t" })]),
    ).toEqual([]);
  });

  it("sends utang and pautang on the day they're due", () => {
    const sends = withoutNudge([
      item({ kind: "utang", id: "ana", name: "Pay back Ana", amount: 500, dueOn: "2026-12-10" }),
      item({
        kind: "pautang",
        flow: "in",
        id: "ben",
        name: "Ben pays you back",
        amount: 300,
        dueOn: "2026-12-11",
      }),
    ]);
    expect(sends).toEqual([
      {
        send_on: "2026-12-10",
        kind: "people",
        source: "people|ana|2026-12-10",
        title: "Pay back Ana today",
        body: "₱500",
        url: "/money/people/ana",
      },
      {
        send_on: "2026-12-11",
        kind: "people",
        source: "people|ben|2026-12-11",
        title: "Ben pays you back today",
        body: "₱300",
        url: "/money/people/ben",
      },
    ]);
  });

  it("ends with a nudge to open Pong on the window's last day", () => {
    const nudge = pushReminders([], TODAY);
    expect(nudge).toEqual([
      {
        send_on: "2026-12-30",
        kind: "nudge",
        source: "nudge|2026-12-30",
        title: "Open Pong",
        body: "To keep reminders coming",
        url: "/",
      },
    ]);
    expect(PUSH_DAYS).toBe(30);
  });

  it("keeps titles within what the table allows", () => {
    const [first] = withoutNudge([item({ name: "x".repeat(200) })]);
    expect(first.title.length).toBeLessThanOrEqual(80);
  });
});
