import { act, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getStudentMode } from "@/lib/auth";
import * as data from "@/lib/data";
import type { Account, PlanInputs } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { WORKER_RULES } from "@/lib/payment-plan";
import HomePage from "./page";

// The real Home with made-up data: what's late, apart from what's next.

vi.mock("next/server", () => ({ connection: async () => {}, after: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => ({ name: "Mia" }),
  getStudentMode: vi.fn(async () => ({ student: false, nextAllowanceOn: null })),
}));
vi.mock("@/lib/fx", () => ({ getUsdRate: async () => null }));
vi.mock("@/lib/push-snapshot", () => ({ savePushReminders: async () => {} }));
vi.mock("@/lib/widget-snapshot", () => ({ saveWidgetSnapshot: async () => {} }));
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
  getPayPrompt: vi.fn(async () => null),
  getTransactions: async () => [],
  getCashSpent: async () => 0,
  getCapLines: async () => [],
  getBillTags: async () => new Map(),
  getBudgets: async () => [],
  getGoals: async () => [],
  getBudgetPeriod: async () => ({ start: "2026-12-16", end: "2026-12-31", byPayday: false }),
  getUserCategories: async () => [],
  withoutArchived: async () => [],
}));

const accounts = [
  { id: "cash", name: "Cash on Hand", type: "cash", balance: 9000 },
  { id: "atome", name: "Atome", type: "credit_line", balance: -8518.29 },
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
const onAtome = { kind: "installment", dueOn: "2026-12-16", lenderId: "atome" } as const;
const payday = item("Payday", { kind: "payday", flow: "in", amount: 12000, dueOn: "2026-12-31" });

async function open(items: ForecastItem[]) {
  vi.mocked(data.getPlanInputs).mockResolvedValue({
    accounts,
    inWallets: 9000,
    setAside: 0,
    payday: null,
    people: [],
    items,
    student: false,
    nextAllowance: null,
    allowanceReminder: null,
    rules: WORKER_RULES,
    savingSkips: [],
  } as PlanInputs);
  await act(async () => {
    render(<HomePage />);
  });
  return within(await screen.findByRole("region", { name: "Next 7 days" }));
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Home, what's due", () => {
  it("puts late bills first with their total, and the rest under Next 7 days", async () => {
    const next = await open([
      item("Maxim", { ...onAtome, amount: 7000 }),
      item("Shawarma", { ...onAtome, amount: 730.29 }),
      item("Rent", { amount: 1000 }),
      payday,
    ]);
    const late = within(screen.getByRole("region", { name: "Late" }));
    expect(late.getAllByText("₱7,730.29")).toHaveLength(2);
    expect(late.getByText("Bill · 10 days late")).toBeInTheDocument();
    expect(late.getByRole("button", { name: "Pay: Atome" })).toHaveTextContent("Pay");
    expect(late.getAllByRole("listitem")).toHaveLength(1);
    // Due today isn't late.
    expect(next.getByText("Rent")).toBeInTheDocument();
    expect(next.getByRole("button", { name: "Add pay: Payday" })).toBeInTheDocument();
  });

  it("has no Late when nothing is", async () => {
    await open([item("Rent", {}), payday]);
    expect(screen.queryByRole("heading", { name: "Late" })).not.toBeInTheDocument();
  });

  it("doesn't call pay you haven't added yet late", async () => {
    vi.mocked(data.getPayPrompt).mockResolvedValue({
      item: { ...payday, dueOn: "2026-12-24" },
      label: "Dec 24 payday",
    });
    const next = await open([item("Rent", {})]);
    expect(screen.queryByRole("heading", { name: "Late" })).not.toBeInTheDocument();
    expect(next.getAllByRole("listitem")[0]).toHaveTextContent("Pay · Expected Dec 24");
    vi.mocked(data.getPayPrompt).mockResolvedValue(null);
  });

  it("says about when a late bill's amount isn't sure", async () => {
    await open([
      item("Meralco", { dueOn: "2026-12-20", amount: 2450, estimate: true }),
      item("Water", { dueOn: "2026-12-22", amount: null }),
    ]);
    const late = screen.getByRole("region", { name: "Late" });
    expect(late).toHaveTextContent("Lateabout ₱2,450");
  });
});

describe("Home, tools", () => {
  const tools = () =>
    within(screen.getByRole("region", { name: "Tools" }))
      .getAllByRole("link")
      .map((l) => [l.getAttribute("aria-label"), l.getAttribute("href")]);

  it("has the tools a tap away", async () => {
    await open([payday]);
    expect(tools()).toEqual([
      ["Grocery mode", "/grocery"],
      ["Compare prices", "/compare"],
      ["Insights", "/insights"],
      ["My pay", "/payroll"],
    ]);
  });

  it("has no My pay in student mode", async () => {
    vi.mocked(getStudentMode).mockResolvedValue({ student: true, nextAllowanceOn: null });
    await open([]);
    expect(tools().map(([name]) => name)).toEqual(["Grocery mode", "Compare prices", "Insights"]);
    vi.mocked(getStudentMode).mockResolvedValue({ student: false, nextAllowanceOn: null });
  });

  it("opens every bill from Next 7 days", async () => {
    const next = await open([payday]);
    expect(next.getByRole("link", { name: "All bills ›" })).toHaveAttribute(
      "href",
      "/plan/payments",
    );
  });
});
