import { describe, expect, it } from "vitest";
import { itemLabel, project, type ForecastItem } from "./forecast";
import { asLineBills, billHref, lastPaidBill, oneBill } from "./line-bills";

const accounts = [
  { id: "atome", name: "Atome", type: "credit_line" },
  { id: "sloan", name: "SLoan", type: "loan" },
  { id: "cash", name: "Cash on Hand", type: "cash" },
];

const item = (id: string, over: Partial<ForecastItem> = {}): ForecastItem => ({
  key: `installment|${id}`,
  kind: "installment",
  flow: "out",
  id,
  name: id,
  amount: 100,
  dueOn: "2026-12-16",
  accountId: null,
  category: null,
  estimate: false,
  transactionId: null,
  lenderId: "atome",
  ...over,
});

describe("asLineBills", () => {
  it("makes one row of everything due on a credit line the same day", () => {
    const [bill, ...rest] = asLineBills(
      [
        item("groceries", { amount: 808.5 }),
        item("hairbox", { amount: 456.12, accountId: "cash", fee: 1.5 }),
        item("maxim", { amount: 56, accountId: "cash" }),
      ],
      accounts,
    );
    expect(rest).toEqual([]);
    expect(bill).toMatchObject({
      key: "line|atome|2026-12-16",
      name: "Atome",
      amount: 1320.62,
      dueOn: "2026-12-16",
      lenderId: "atome",
      accountId: "cash",
      fee: 1.5,
      billIds: ["groceries", "hairbox", "maxim"],
    });
    expect(itemLabel(bill)).toBe("Bill");
  });

  it("keeps each due date its own bill, in date order", () => {
    const out = asLineBills([item("b", { dueOn: "2027-01-16" }), item("a"), item("c")], accounts);
    expect(out.map((i) => [i.dueOn, i.billIds])).toEqual([
      ["2026-12-16", ["a", "c"]],
      ["2027-01-16", ["b"]],
    ]);
  });

  it("names a bill with one item after the line too", () => {
    expect(asLineBills([item("shawarma")], accounts)[0]).toMatchObject({
      name: "Atome",
      billIds: ["shawarma"],
    });
  });

  it("leaves loans, unbought plans and other bills as they are", () => {
    const others = [
      item("loan", { lenderId: "sloan" }),
      item("plan", { kind: "planned", boughtOn: "2026-12-01" }),
      item("gone", { lenderId: "archived" }),
      item("rent", { kind: "bill", lenderId: null }),
    ];
    const out = asLineBills([...others, item("a")], accounts);
    expect(out).toHaveLength(5);
    for (const o of others) expect(out).toContainEqual(o);
  });

  it("keeps what's paid apart from what isn't, by the day it was paid", () => {
    const early = { transactionId: "t1", paidOn: "2026-12-10" };
    const out = asLineBills(
      [
        item("a", early),
        item("b", early),
        item("c", { ...early, paidOn: "2026-12-12" }),
        item("d"),
      ],
      accounts,
    );
    expect(out.map((i) => [i.paidOn, Boolean(i.transactionId), i.billIds])).toEqual(
      expect.arrayContaining([
        ["2026-12-10", true, ["a", "b"]],
        ["2026-12-12", true, ["c"]],
        [undefined, false, ["d"]],
      ]),
    );
    expect(out).toHaveLength(3);
    expect(new Set(out.map((i) => i.key)).size).toBe(3);
  });

  it("doesn't change the forecast", () => {
    const items = [item("a", { amount: 0.1 }), item("b", { amount: 0.2 }), item("c")];
    const days = (list: ForecastItem[]) => project(500, list, "2026-12-10", 14).days;
    expect(days(asLineBills(items, accounts))).toEqual(days(items));
  });

  it("starts on the wallet most of the bill is paid from", () => {
    const [bill] = asLineBills(
      [
        item("a", { accountId: "gcash", amount: 50 }),
        item("b", { accountId: "gcash", amount: 60 }),
        item("c", { accountId: "cash", amount: 100 }),
      ],
      accounts,
    );
    expect(bill.accountId).toBe("gcash");
  });

  it("links to the bills on the line's page", () => {
    expect(billHref("atome")).toBe("/money/atome#upcoming-heading");
  });
});

describe("oneBill", () => {
  it("is one payment for all of them, called what you say", () => {
    expect(
      oneBill([item("a", { accountId: "cash" }), item("b", { amount: 15.5 })], "Atome"),
    ).toEqual(
      expect.objectContaining({
        name: "Atome",
        amount: 115.5,
        accountId: "cash",
        billIds: ["a", "b"],
      }),
    );
  });
});

describe("lastPaidBill", () => {
  const pay = (id: string, dueOn: string, transactionId: string | null = `t-${id}`) => ({
    id,
    dueOn,
    amount: 10.1,
    transactionId,
  });
  const dates = (on: Record<string, string>) =>
    new Map(Object.entries(on).map(([id, d]) => [`t-${id}`, d]));

  it("is what was due and paid on the same days, latest first", () => {
    const bill = lastPaidBill(
      [
        pay("a", "2026-12-16"),
        pay("b", "2026-12-16"),
        pay("early", "2026-12-16"),
        pay("old", "2026-11-16"),
        pay("open", "2026-12-16", null),
      ],
      dates({ a: "2026-12-26", b: "2026-12-26", early: "2026-12-20", old: "2026-12-26" }),
      "2026-12-19",
    );
    expect(bill).toEqual({
      dueOn: "2026-12-16",
      paidOn: "2026-12-26",
      ids: ["a", "b"],
      total: 20.2,
    });
  });

  it("is nothing once it's too long ago, or nothing's paid", () => {
    const paid = [pay("a", "2026-12-16")];
    expect(lastPaidBill(paid, dates({ a: "2026-12-18" }), "2026-12-19")).toBeNull();
    expect(lastPaidBill(paid, new Map(), "2026-12-19")).toBeNull();
    expect(lastPaidBill([], new Map(), "2026-12-19")).toBeNull();
  });
});
