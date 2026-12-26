import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { payInstallments } from "@/app/credit-actions";
import * as data from "@/lib/data";
import type { Account, InstallmentPlan } from "@/lib/data";
import type { Person } from "@/lib/people";
import AccountPage from "./page";

// The real page with made-up data: what's on a bill, and paying it.

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/app/credit-actions", () => ({
  payInstallments: vi.fn(async () => ({})),
  undoInstallments: vi.fn(async () => ({})),
}));
vi.mock("@/app/plan-actions", () => ({}));
vi.mock("@/app/people-actions", () => ({}));
vi.mock("@/app/transaction-actions", () => ({}));
vi.mock("@/app/wallet-actions", () => ({}));
vi.mock("@/lib/dates", async (real) => ({
  ...(await real<typeof import("@/lib/dates")>()),
  today: () => "2026-12-26",
}));
vi.mock("@/lib/data", () => ({
  // As in data.ts, which only loads on the server.
  installmentInputs: (plans: InstallmentPlan[]) =>
    plans.flatMap((plan) =>
      plan.payments.map((p) => ({
        id: p.id,
        name: plan.months > 1 ? `${plan.name} (${p.seq} of ${plan.months})` : plan.name,
        dueOn: p.dueOn,
        amount: p.amount,
        payFromAccountId: plan.payFromAccountId,
        transactionId: p.transactionId,
        lenderAccountId: plan.accountId,
        seq: p.seq,
        months: plan.months,
        fee: p.feePart,
      })),
    ),
  getAccounts: vi.fn(),
  getInstallmentPlans: vi.fn(),
  getPeople: vi.fn(async () => []),
  getScheduledFor: vi.fn(async () => []),
  getSplitsPaidWith: vi.fn(async () => new Map()),
  getTransactionDates: vi.fn(),
  getUnbilledPurchases: vi.fn(async () => []),
}));

const ATOME = "11111111-1111-1111-1111-111111111111";
const SLOAN = "22222222-2222-2222-2222-222222222222";

const account = (over: Partial<Account>) =>
  ({
    type: "cash",
    startingBalance: 0,
    balance: 0,
    creditLimit: null,
    dueDay: null,
    cutoffDay: null,
    archived: false,
    purpose: "spending",
    currency: "PHP",
    ...over,
  }) as Account;

const plan = (id: string, name: string, amount: number, over: Partial<InstallmentPlan> = {}) =>
  ({
    id,
    kind: "bnpl",
    accountId: ATOME,
    name,
    principal: amount,
    feeTotal: 0,
    months: 1,
    payFromAccountId: null,
    sourceTxnId: `t-${id}`,
    personId: null,
    payBy: "wallet",
    payments: [
      {
        id: `p-${id}`,
        planId: id,
        seq: 1,
        dueOn: "2026-12-16",
        amount,
        principalPart: amount,
        feePart: 0,
        transactionId: null,
      },
    ],
    ...over,
  }) as InstallmentPlan;

async function open(id: string, plans: InstallmentPlan[]) {
  vi.mocked(data.getInstallmentPlans).mockResolvedValue(plans);
  await act(async () => {
    render(<AccountPage params={Promise.resolve({ id })} searchParams={Promise.resolve({})} />);
  });
  await screen.findByRole("heading", { level: 1 });
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(data.getAccounts).mockResolvedValue([
    account({ id: ATOME, name: "Atome", type: "credit_line", balance: -8518.29, dueDay: 16 }),
    account({ id: SLOAN, name: "SLoan", type: "loan", balance: -3000 }),
    account({ id: "gcash", name: "GCash", type: "ewallet", balance: 100 }),
    account({ id: "cash", name: "Cash on Hand", balance: 9000 }),
  ]);
  vi.mocked(data.getPeople).mockResolvedValue([{ id: "cyra", name: "Cyra" } as Person]);
  vi.mocked(data.getTransactionDates).mockResolvedValue(
    new Map([
      ["t-s1", "2026-11-09"],
      ["t-s2", "2026-11-27"],
      ["t-dinner", "2026-11-30"],
      ["t-shoes", "2026-11-12"],
    ]),
  );
});

const atomePlans = () => [
  plan("s1", "Shawarma", 115),
  plan("s2", "Shawarma", 115, { payFromAccountId: "cash" }),
  plan("hand", "Old installment", 2125.67, { sourceTxnId: null }),
  plan("dinner", "Dinner", 122, { personId: "cyra" }),
  plan("shoes", "Shoes", 500, { months: 3 }),
];
const bill = () => within(screen.getByRole("region", { name: "Dec 16 bill" }));

describe("a credit line's bill", () => {
  it("tells items with the same name and price apart by the day you bought them", async () => {
    await open(ATOME, atomePlans());
    const shawarmas = bill().getAllByRole("button", { name: /^Shawarma/ });
    expect(shawarmas.map((b) => b.textContent)).toEqual([
      "ShawarmaBought Nov 9₱115",
      "ShawarmaBought Nov 27₱115",
    ]);
    expect(bill().getByRole("button", { name: /Old installment/ })).toHaveTextContent(
      "Added by hand",
    );
    expect(bill().getByRole("button", { name: /Dinner/ })).toHaveTextContent(
      "Bought Nov 30 · Cyra pays this",
    );
    // Nothing to tap by mistake on the rows themselves.
    expect(bill().queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
  });

  it("explains why paying isn't spending only when asked", async () => {
    const user = await open(ATOME, atomePlans());
    const answer = screen.getByText(/You logged the expense when you bought the item/);
    expect(answer).not.toBeVisible();
    await user.click(screen.getByText("Why isn't paying this counted as spending?"));
    expect(answer).toBeVisible();
  });

  it("asks which wallet before paying your part of the bill", async () => {
    const user = await open(ATOME, atomePlans());
    await user.click(screen.getByRole("button", { name: "Pay · ₱2,855.67: Atome" }));
    expect(payInstallments).not.toHaveBeenCalled();
    const sheet = within(screen.getByRole("dialog", { name: "Pay it from: Atome" }));
    expect(sheet.getByText(/4 items/)).toBeInTheDocument();
    expect(sheet.getByRole("radio", { name: /Cash on Hand/ })).toBeChecked();
    expect(sheet.getByText(/Not enough/)).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Pay · ₱2,855.67" }));
    const [ids, wallet] = vi.mocked(payInstallments).mock.calls[0];
    expect([...ids].sort()).toEqual(["p-hand", "p-s1", "p-s2", "p-shoes"]);
    expect(wallet).toBe("cash");
  });

  it("opens an item to pay only it, edit it or remove it", async () => {
    const user = await open(ATOME, atomePlans());
    await user.click(bill().getAllByRole("button", { name: /^Shawarma/ })[1]);
    const sheet = within(screen.getByRole("dialog", { name: "Shawarma" }));
    expect(sheet.getByText("On the Dec 16 Atome bill")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Edit Shawarma" })).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Remove Shawarma" })).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Pay only this · ₱115: Shawarma" }));
    await user.click(screen.getByRole("button", { name: "Pay only this · ₱115" }));
    expect(payInstallments).toHaveBeenCalledExactlyOnceWith(["p-s2"], "cash");
  });

  it("has They paid for someone else's, and sends monthly ones to Installments", async () => {
    const user = await open(ATOME, atomePlans());
    await user.click(bill().getByRole("button", { name: /Dinner/ }));
    let sheet = within(screen.getByRole("dialog", { name: "Dinner" }));
    expect(sheet.getByRole("button", { name: "They paid" })).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: /Pay only this/ })).not.toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Close" }));

    await user.click(bill().getByRole("button", { name: /Shoes/ }));
    sheet = within(screen.getByRole("dialog", { name: "Shoes (1 of 3)" }));
    expect(sheet.getByText(/Edit or remove it under Installments/)).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
  });
});

describe("a loan", () => {
  it("asks which wallet too", async () => {
    const user = await open(SLOAN, [
      plan("loan", "SLoan", 944.59, { kind: "loan", accountId: SLOAN }),
    ]);
    await user.click(screen.getByRole("button", { name: "Pay · ₱944.59: SLoan" }));
    expect(screen.getByRole("dialog", { name: "Pay it from: SLoan" })).toBeInTheDocument();
    expect(payInstallments).not.toHaveBeenCalled();
  });
});
