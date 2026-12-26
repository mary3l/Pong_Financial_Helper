import { act, cleanup, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as data from "@/lib/data";
import type { Account, PlanInputs } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { WORKER_RULES } from "@/lib/payment-plan";
import type { Schedule } from "@/lib/schedule";
import ForecastPage from "./page";
import PaymentsPage from "./payments/page";
import { BillsViews, BudgetsViews, PlanTabs } from "./plan-tabs";

// Plan with made-up data: each bill is in one place, and what the old lists did still works.

vi.mock("next/server", () => ({ connection: async () => {}, after: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/push-snapshot", () => ({ savePushReminders: async () => {} }));
vi.mock("@/app/actions", () => ({}));
vi.mock("@/app/credit-actions", () => ({}));
vi.mock("@/app/plan-actions", () => ({}));
vi.mock("@/app/people-actions", () => ({}));
vi.mock("@/app/transaction-actions", () => ({}));
vi.mock("@/lib/dates", async (real) => ({
  ...(await real<typeof import("@/lib/dates")>()),
  today: () => "2026-12-26",
}));
vi.mock("@/lib/data", () => ({
  getPlanInputs: vi.fn(),
  getPayroll: async () => null,
  getTransactions: async () => [],
  getCashSpent: async () => 0,
  getCapLines: async () => [],
}));

const accounts = [
  { id: "cash", name: "Cash on Hand", type: "cash", balance: 11500 },
  { id: "atome", name: "Atome", type: "credit_line", balance: -8518.29 },
  { id: "sloan", name: "SLoan", type: "loan", balance: -9000 },
].map((a) => ({ currency: "PHP", purpose: "spending", archived: false, ...a }) as Account);

const item = (id: string, over: Partial<ForecastItem>): ForecastItem => ({
  key: `k|${id}`,
  kind: "bill",
  flow: "out",
  id,
  name: id,
  amount: 100,
  dueOn: "2026-12-26",
  accountId: null,
  category: "bills",
  estimate: false,
  transactionId: null,
  ...over,
});
const pay = (dueOn: string) =>
  item(`Payday ${dueOn}`, { kind: "payday", flow: "in", amount: 12000, dueOn });

const items = [
  item("Maxim", { kind: "installment", dueOn: "2026-12-16", lenderId: "atome", amount: 7000 }),
  item("Shawarma", { kind: "installment", dueOn: "2026-12-16", lenderId: "atome", amount: 730.29 }),
  item("Internet", { dueOn: "2026-12-27", amount: 1500, accountId: "cash" }),
  pay("2026-12-31"),
  item("Electricity", { dueOn: "2027-01-05", amount: null }),
  item("SLoan (2 of 6)", {
    kind: "installment",
    dueOn: "2027-01-10",
    lenderId: "sloan",
    amount: 3400,
  }),
  pay("2027-01-15"),
];
const payday = {
  kind: "payday",
  frequency: "twice_monthly",
  day1: 15,
  day2: 31,
  amount: 12000,
} as unknown as Schedule;

function inputs(over: Partial<PlanInputs> = {}) {
  vi.mocked(data.getPlanInputs).mockResolvedValue({
    accounts,
    inWallets: 11500,
    setAside: 0,
    payday,
    people: [],
    items,
    student: false,
    nextAllowance: null,
    allowanceReminder: null,
    rules: WORKER_RULES,
    ...over,
  } as PlanInputs);
}

async function openBills(over: Partial<PlanInputs> = {}, search: Record<string, string> = {}) {
  inputs(over);
  await act(async () => {
    render(<PaymentsPage params={Promise.resolve({})} searchParams={Promise.resolve(search)} />);
  });
}

async function openForecast(over: Partial<PlanInputs> = {}) {
  inputs(over);
  await act(async () => {
    render(<ForecastPage params={Promise.resolve({})} searchParams={Promise.resolve({})} />);
  });
}

const row = (name: string) => within(screen.getByText(name).closest("li")!);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Plan's tabs", () => {
  it("opens every old tab's address from one of the three", () => {
    const hrefs = (ui: React.ReactElement) => {
      render(ui);
      const links = screen.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")]);
      cleanup();
      return links;
    };
    expect(hrefs(<PlanTabs current="bills" />)).toEqual([
      ["Forecast", "/plan"],
      ["Bills", "/plan/payments"],
      ["Budgets", "/plan/budgets"],
    ]);
    expect(hrefs(<BillsViews current="list" />)).toEqual([
      ["List", "/plan/payments"],
      ["Calendar", "/plan/payments?view=calendar"],
      ["Manage", "/plan/scheduled"],
    ]);
    expect(hrefs(<BudgetsViews current="wishlist" />)).toEqual([
      ["Budgets", "/plan/budgets"],
      ["Wishlist", "/plan/wishlist"],
    ]);
  });
});

describe("Plan › Bills › List", () => {
  it("shows each bill once, late ones today", async () => {
    await openBills();
    const today = within(screen.getByRole("region", { name: "Today" }));
    expect(today.getByText("Atome")).toBeInTheDocument();
    expect(today.getByText("Late")).toBeInTheDocument();
    for (const name of ["Atome", "Internet", "Electricity", "SLoan (2 of 6)"])
      expect(screen.getAllByText(name)).toHaveLength(1);
    expect(screen.getAllByText("₱7,730.29")).toHaveLength(2); // the bill, and that month's total
  });

  it("edits what's set up in Manage, not a BNPL bill or loan", async () => {
    await openBills();
    expect(screen.getByRole("link", { name: "Edit Internet" })).toHaveAttribute(
      "href",
      "/plan/scheduled?edit=Internet",
    );
    expect(screen.queryByRole("link", { name: "Edit Atome" })).not.toBeInTheDocument();
    expect(row("SLoan (2 of 6)").queryByText("Edit")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See 2 items on the Atome bill" })).toHaveAttribute(
      "href",
      "/money/atome#upcoming-heading",
    );
  });

  it("keeps a bill with no amount yet, to pay once it's a week away", async () => {
    await openBills();
    expect(row("Electricity").getByText("Amount not set")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit Electricity" })).toBeInTheDocument();
    expect(row("Electricity").queryByText("Pay")).not.toBeInTheDocument();
    cleanup();
    await openBills({ items: [item("Water", { dueOn: "2026-12-28", amount: null })] });
    expect(row("Water").getByRole("link", { name: "Pay" })).toHaveAttribute(
      "href",
      expect.stringContaining("/add?"),
    );
  });

  it("adds pay that's due within a week, not later", async () => {
    await openBills();
    expect(screen.getByRole("button", { name: "Add pay: Payday 2026-12-31" })).toBeInTheDocument();
    expect(row("Payday 2027-01-15").queryByRole("button")).not.toBeInTheDocument();
  });

  it("says how much of your pay goes to BNPL and loans", async () => {
    await openBills();
    const share = within(screen.getByRole("region", { name: "BNPL & loans: 14% of your pay" }));
    expect(share.getByText("Dec 31 – Jan 30, 2027 · ₱3,400 of ₱24,000")).toBeInTheDocument();
    expect(share.getAllByText("Within Pong's 15% guide.").length).toBeGreaterThan(0);
    // The days before payday have no pay to compare with.
    expect(share.getByText("Dec 26 – Dec 30")).toBeInTheDocument();
    expect(share.getByText("No pay comes in these days.")).toBeInTheDocument();
  });

  it("has no share of pay without BNPL or loans, and says when nothing's due", async () => {
    await openBills({ items: [] });
    expect(screen.queryByText(/BNPL & loans/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add bills & income" })).toHaveAttribute(
      "href",
      "/plan/scheduled",
    );
  });

  it("opens the calendar from its own address", async () => {
    await openBills({}, { view: "calendar" });
    const views = within(screen.getByRole("navigation", { name: "Bills view" }));
    expect(views.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
    expect(views.getByRole("link", { name: "List" })).not.toHaveAttribute("aria-current");
  });
});

describe("Plan › Forecast", () => {
  it("leaves paying and the share of pay to Bills", async () => {
    await openForecast();
    expect(screen.getByRole("heading", { name: "Projected balance" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bills by payday" })).toBeInTheDocument();
    expect(screen.queryByText("What's coming")).not.toBeInTheDocument();
    expect(screen.queryByText(/BNPL & loan/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pay/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "See and pay your bills" })).toHaveLength(1);
  });

  it("still leads to Bills with no payday set", async () => {
    await openForecast({ payday: null });
    expect(screen.queryByRole("heading", { name: "Bills by payday" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See and pay your bills" })).toHaveAttribute(
      "href",
      "/plan/payments",
    );
  });
});
