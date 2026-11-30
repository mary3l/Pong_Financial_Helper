import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { removePaydaySaving, savePaydaySaving } from "@/app/saving-actions";
import type { Account } from "@/lib/data";
import { PaydaySavings } from "./payday-savings";

vi.mock("@/app/saving-actions", () => ({
  savePaydaySaving: vi.fn(async () => ({})),
  removePaydaySaving: vi.fn(async () => ({})),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function account(id: string, name: string, patch: Partial<Account> = {}): Account {
  return {
    id,
    name,
    type: "ewallet",
    startingBalance: 0,
    balance: 1000,
    creditLimit: null,
    dueDay: null,
    cutoffDay: null,
    archived: false,
    purpose: "savings",
    interestRate: null,
    interestSince: null,
    interestPayout: "daily",
    goalAmount: null,
    goalDate: null,
    currency: "PHP",
    fxRate: null,
    boughtAt: null,
    fxAsOf: null,
    maturesOn: null,
    ...patch,
  };
}

const gcash = account("gcash", "GCash", { purpose: "spending" });
const maribank = account("maribank", "MariBank", { type: "bank", interestRate: 3.25 });
const gotyme = account("gotyme", "GoTyme", { interestRate: 3.5, interestPayout: "monthly" });
const emergency = account("emergency", "Emergency fund", { type: "cash", purpose: "emergency" });

const TODAY = "2026-12-10";

function renderIt(props: Partial<React.ComponentProps<typeof PaydaySavings>> = {}) {
  const user = userEvent.setup();
  render(
    <PaydaySavings
      savings={[]}
      into={[emergency, maribank, gotyme]}
      from={[gcash]}
      perYear={24}
      nextPayday="2026-12-15"
      payFrom="gcash"
      today={TODAY}
      {...props}
    />,
  );
  return user;
}

beforeEach(() => vi.clearAllMocks());

describe("PaydaySavings", () => {
  it("lets you pick where, the wallet that earns most first, and saves it", async () => {
    const user = renderIt();
    await user.click(screen.getByRole("button", { name: /Save every payday/ }));
    await user.type(screen.getByLabelText("Amount"), "2000");
    const into = within(screen.getByRole("group", { name: "Into" }));
    const cards = into.getAllByRole("button");
    expect(cards.map((c) => c.textContent)).toEqual([
      expect.stringMatching(/^GoTyme.*3\.5% a year · added monthly.*a year on this saving/),
      expect.stringMatching(/^MariBank.*3\.25% a year · added daily.*a year on this saving/),
      expect.stringMatching(/^Emergency fund.*No interest$/),
    ]);
    expect(screen.getByText("Every payday · next Dec 15")).toBeInTheDocument();
    await user.click(into.getByRole("button", { name: /^GoTyme/ }));
    // Where your pay lands is picked to save from.
    expect(
      within(screen.getByRole("group", { name: "From" })).getByRole("button", { name: "GCash" }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(savePaydaySaving).toHaveBeenCalledWith(
      { toAccountId: "gotyme", amount: 2000, accountId: "gcash" },
      undefined,
    );
  });

  it("shows each saving, edits it, and removes it on a second tap", async () => {
    const user = renderIt({
      savings: [{ id: "sv", toAccountId: "gotyme", accountId: null, amount: 2000 }],
    });
    expect(screen.getByText("₱2,000 → GoTyme")).toBeInTheDocument();
    expect(screen.getByText("from any wallet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit ₱2,000 to GoTyme" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(removePaydaySaving).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Tap again" }));
    expect(removePaydaySaving).toHaveBeenCalledWith("sv");
  });

  it("asks for a payday first", () => {
    renderIt({ perYear: null });
    expect(screen.getByRole("link", { name: "Set your payday first ›" })).toHaveAttribute(
      "href",
      "/settings/payday",
    );
    expect(screen.queryByRole("button", { name: /Save every payday/ })).not.toBeInTheDocument();
  });
});
