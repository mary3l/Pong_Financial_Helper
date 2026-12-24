import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { fail, fakeSupabase } from "@/test/fake-supabase";
import { getPayPrompt, getPaydayRows, getRecurringItems } from "./data";

vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

// ₱20,914 a month paid every Friday, with PERA: the amounts on a payslip.
const friday = {
  id: "pay",
  kind: "payday",
  name: "Payday",
  amount: 4826.31,
  amount_varies: true,
  account_id: "bank",
  category: null,
  frequency: "weekly",
  day1: 5,
  day2: null,
  ends_on: null,
  created_at: "2026-12-01T00:00:00Z",
};
const settings = {
  user_id: "user-1",
  daily_rate: 950.64,
  monthly_pay: 20914,
  hours_per_day: 8,
  start_time: "08:00:00",
  overtime_rate: 1,
  employment: "government",
  allowance: 2000,
};
const deduction = { id: "g", name: "GSIS", amount: 3032.53, kind: "gsis", taken: "each" };

type Seed = NonNullable<Parameters<typeof fakeSupabase>[0]>;
let db: ReturnType<typeof fakeSupabase>;
function useDb(seed: Seed = {}) {
  db = fakeSupabase({
    recurring_items: [friday],
    payroll_settings: [settings],
    payroll_deductions: [deduction],
    ...seed,
  });
  vi.mocked(createClient).mockResolvedValue(db.client);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-08T02:00:00Z"));
  useDb();
});
afterEach(() => vi.useRealTimers());

/** Payday of `due` added to the bank on `on`. */
const received = (due: string, amount: number, on = due): Seed => ({
  bill_payments: [{ recurring_item_id: "pay", due_on: due, transaction_id: "t1" }],
  transactions: [
    {
      id: "t1",
      type: "income",
      category: "salary",
      amount,
      account_id: "bank",
      occurred_on: on,
      note: "Payday",
    },
  ],
});

describe("getPayPrompt", () => {
  it("asks if today's payday came in, with its estimate", async () => {
    const prompt = await getPayPrompt("2027-01-08");
    expect(prompt.waiting).toMatchObject({
      label: "Week 2",
      item: { dueOn: "2027-01-08", amount: 3577.47, accountId: "bank" },
    });
    expect(prompt.received).toBeNull();
    expect(prompt.month).toBeNull();
  });

  it("still asks days later, but only about the latest one", async () => {
    expect((await getPayPrompt("2027-01-14")).waiting?.item.dueOn).toBe("2027-01-08");
    expect((await getPayPrompt("2027-01-15")).waiting?.item.dueOn).toBe("2027-01-15");
  });

  it("doesn't ask about a payday from before you set it up", async () => {
    useDb({ recurring_items: [{ ...friday, created_at: "2027-01-10T00:00:00Z" }] });
    expect((await getPayPrompt("2027-01-12")).waiting).toBeNull();
    expect((await getPayPrompt("2027-01-15")).waiting).not.toBeNull();
  });

  it("doesn't ask once you added your salary yourself", async () => {
    useDb({ transactions: received("2027-01-08", 3500).transactions });
    expect((await getPayPrompt("2027-01-08")).waiting).toBeNull();
  });

  it("shows what came in for the rest of the day, after any loan paid from it", async () => {
    const seed = received("2027-01-08", 3577.47);
    useDb({
      ...seed,
      transactions: [
        ...seed.transactions,
        {
          id: "loan",
          type: "transfer",
          amount: 1000,
          account_id: "bank",
          occurred_on: "2027-01-08",
          note: "MPL · from pay",
        },
      ],
    });
    const { waiting, received: got } = await getPayPrompt("2027-01-08");
    expect(waiting).toBeNull();
    expect(got).toMatchObject({
      receipt: { transactionId: "t1", accountId: "bank", amount: 2577.47 },
      next: { dueOn: "2027-01-15", amount: 3576 },
    });
    expect((await getPayPrompt("2027-01-09")).received).toBeNull();
  });

  it("asks about the month a few days before its first payday", async () => {
    useDb({ payroll_months: [] });
    const { month, waiting } = await getPayPrompt("2027-02-03");
    // Last Friday's is still there to answer first.
    expect(waiting?.item.dueOn).toBe("2027-01-29");
    expect(month).toEqual({
      month: "2027-02",
      paydays: [
        { date: "2027-02-05", label: "Week 1", amount: 6470 },
        { date: "2027-02-12", label: "Week 2", amount: 4471.47 },
        { date: "2027-02-19", label: "Week 3", amount: 4470 },
        { date: "2027-02-26", label: "Week 4", amount: 4470 },
      ],
    });
    useDb({ payroll_months: [{ month: "2027-02-01", amounts: null }] });
    expect((await getPayPrompt("2027-02-03")).month).toBeNull();
  });

  it("asks nothing without a payday, and never about the month before step 35", async () => {
    useDb({ recurring_items: [] });
    expect(await getPayPrompt("2027-01-08")).toEqual({
      waiting: null,
      received: null,
      month: null,
    });
    useDb();
    db.respond((q) => (q.table === "payroll_months" ? fail("PGRST205") : undefined));
    const prompt = await getPayPrompt("2027-02-05");
    expect(prompt.month).toBeNull();
    expect(prompt.waiting?.item.amount).toBe(6470);
  });
});

describe("getPaydayRows", () => {
  const rows = async (today = "2027-01-08") =>
    getPaydayRows(await getRecurringItems(), "2027-01-01", "2027-02-01", today);

  it("lists the month: what came in, and what can be added now", async () => {
    useDb(received("2027-01-01", 5500));
    const list = await rows();
    expect(list.map((r) => [r.label, r.amount, Boolean(r.receipt), r.canAdd])).toEqual([
      ["Week 1", 5500, true, false],
      ["Week 2", 3577.47, false, true],
      ["Week 3", 3576, false, false],
      ["Week 4", 3576, false, false],
      ["Week 5", 3576, false, false],
    ]);
    expect(list.map((r) => r.allowance)).toEqual(["PERA", null, null, null, null]);
    // The day after, last week's can still be added, and the next one early.
    expect((await rows("2027-01-09")).map((r) => r.canAdd)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });

  it("keeps a week you typed as no pay, with nothing to add", async () => {
    useDb({ payroll_months: [{ month: "2027-01-01", amounts: [5576, 0, 3576, 3576, 3576] }] });
    expect((await rows())[1]).toMatchObject({ label: "Week 2", item: null, canAdd: false });
  });

  it("uses your last pay as the guess when it changes each time", async () => {
    useDb({ payroll_settings: [{ ...settings, varies: true }] });
    expect((await rows()).map((r) => r.amount)).toEqual(Array(5).fill(4826.31));
  });
});
