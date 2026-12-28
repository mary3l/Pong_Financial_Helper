import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { removePaydaySaving, savePaydaySaving, undoSkip } from "@/app/saving-actions";
import type { Account } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { formatPeso } from "@/lib/money";
import { spareEachPayday } from "@/lib/payday-saving";
import { PaydaySavings } from "./payday-savings";

vi.mock("@/app/saving-actions", () => ({
  savePaydaySaving: vi.fn(async () => ({})),
  removePaydaySaving: vi.fn(async () => ({})),
  undoSkip: vi.fn(async () => ({})),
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

  it("shows each saving, edits it, and asks before removing it", async () => {
    const user = renderIt({
      savings: [{ id: "sv", toAccountId: "gotyme", accountId: null, amount: 2000 }],
    });
    expect(screen.getByText("₱2,000 → GoTyme")).toBeInTheDocument();
    expect(screen.getByText("from any wallet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit ₱2,000 to GoTyme" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(removePaydaySaving).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove saving" }));
    expect(removePaydaySaving).toHaveBeenCalledWith("sv");
  });

  describe("how much to save, from what you really have", () => {
    const paydays = ["2026-12-15", "2026-12-30", "2027-01-15", "2027-01-30"];
    const item = (patch: Partial<ForecastItem>): ForecastItem => ({
      key: `${patch.kind ?? "bill"}|${patch.id ?? "x"}|${patch.dueOn}`,
      kind: "bill",
      flow: "out",
      id: "x",
      name: "x",
      amount: 0,
      dueOn: TODAY,
      accountId: null,
      category: null,
      estimate: false,
      transactionId: null,
      ...patch,
    });
    const items = [
      ...paydays.map((d) =>
        item({ kind: "payday", flow: "in", id: "pay", amount: 18000, dueOn: d }),
      ),
      item({ id: "rent", amount: 6000, dueOn: "2026-12-20" }),
    ];
    const real = { start: 3000, items, paydays, usualPerDay: 450 };
    const spare = spareEachPayday({ ...real, today: TODAY, savingId: null });

    it("suggests what you can spare, and says what it leaves a day", async () => {
      const user = renderIt(real);
      await user.click(screen.getByRole("button", { name: /Save every payday/ }));
      const chip = within(screen.getByRole("group", { name: "Suggested" })).getByRole("button", {
        name: `You can spare · ${formatPeso(spare)}`,
      });
      await user.click(chip);
      expect(screen.getByLabelText("Amount")).toHaveValue(String(spare));
      expect(screen.getByText(/^Leaves ≈ ₱[\d,]+ a day from Dec 15/)).not.toHaveClass(
        "text-coral-text",
      );
    });

    it("warns when it leaves less than you usually spend", async () => {
      const user = renderIt(real);
      await user.click(screen.getByRole("button", { name: /Save every payday/ }));
      await user.type(screen.getByLabelText("Amount"), String(spare + 2000));
      expect(screen.getByText(/you usually spend ₱450/)).toHaveClass("text-coral-text");
    });

    it("says there's nothing to spare when you're already short", async () => {
      const user = renderIt({ ...real, usualPerDay: 5000 });
      await user.click(screen.getByRole("button", { name: /Save every payday/ }));
      expect(screen.queryByRole("button", { name: /You can spare/ })).not.toBeInTheDocument();
      expect(
        screen.getByText(/^Nothing to spare right now: after payday your daily amount/),
      ).toHaveTextContent("under what you usually spend (₱5,000)");
    });

    it("suggests what the picked wallet's goal needs, and says when it's more than you can spare", async () => {
      const user = renderIt({
        ...real,
        goals: { gotyme: { perPayday: spare + 1000, amount: 50000 } },
      });
      await user.click(screen.getByRole("button", { name: /Save every payday/ }));
      expect(
        screen.queryByRole("button", { name: /For your ₱50,000 goal/ }),
      ).not.toBeInTheDocument();
      await user.click(
        within(screen.getByRole("group", { name: "Into" })).getByRole("button", {
          name: /^GoTyme/,
        }),
      );
      expect(screen.getByText("The goal needs more than you can spare.")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /For your ₱50,000 goal/ }));
      expect(screen.getByLabelText("Amount")).toHaveValue(String(spare + 1000));
    });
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

describe("a payday you skipped", () => {
  it("shows under its saving, with Undo", async () => {
    const user = renderIt({
      savings: [{ id: "s1", toAccountId: "maribank", accountId: null, amount: 1000 }],
      skips: [
        { savingId: "s1", dueOn: "2026-12-15" },
        { savingId: "gone", dueOn: "2026-12-30" },
      ],
    });
    expect(screen.getByText("Skipped Dec 15")).toBeVisible();
    expect(screen.queryByText("Skipped Dec 30")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo: save on Dec 15 again" }));
    expect(undoSkip).toHaveBeenCalledWith("s1", "2026-12-15");
  });
});
