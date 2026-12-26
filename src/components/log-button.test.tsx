import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { logRecurring } from "@/app/plan-actions";
import type { Account } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { LogButton } from "./log-button";
import { netOf } from "./pay-sheet";

// The Server Actions are tested on their own; here they're stand-ins so we can
// see what the payday checklist sends.
vi.mock("@/app/plan-actions", () => ({
  logRecurring: vi.fn(async () => ({ transactionId: "t1" })),
  logPlanned: vi.fn(async () => ({})),
  undoPayday: vi.fn(async () => ({})),
}));
vi.mock("@/app/credit-actions", () => ({
  payInstallments: vi.fn(async () => ({})),
  undoInstallment: vi.fn(async () => ({})),
  undoInstallments: vi.fn(async () => ({})),
}));
vi.mock("@/app/people-actions", () => ({ settlePerson: vi.fn(async () => ({})) }));
vi.mock("@/app/transaction-actions", () => ({ deleteTransaction: vi.fn(async () => ({})) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const bank = {
  id: "bank",
  name: "Landbank Payroll",
  type: "bank",
  balance: 240,
  currency: "PHP",
  archived: false,
  purpose: "spending",
} as Account;

// ₱14,300 − ₱1,287 − ₱357.50 − ₱200 − ₱412 − ₱1,500 = ₱10,543.50 lands.
const payday: ForecastItem = {
  key: "payday|pay|2026-11-30",
  kind: "payday",
  flow: "in",
  id: "pay",
  name: "Payday",
  amount: 10543.5,
  dueOn: "2026-11-30",
  accountId: "bank",
  category: "salary",
  estimate: true,
  transactionId: null,
  pay: {
    gross: 14300,
    deductions: [
      { name: "GSIS", amount: 1287, kind: "gsis" },
      { name: "PhilHealth", amount: 357.5, kind: "philhealth" },
      { name: "Pag-IBIG", amount: 200, kind: "pagibig" },
      { name: "Withholding tax", amount: 412, kind: "tax" },
      { name: "GSIS loan (3 of 24)", amount: 1500, loanPaymentId: "lp1" },
    ],
  },
};

async function openChecklist(item: ForecastItem = payday) {
  const user = userEvent.setup();
  render(<LogButton item={item} accounts={[bank]} />);
  await user.click(screen.getByRole("button", { name: `Add pay: ${item.name}` }));
  const sheet = within(screen.getByRole("dialog"));
  if (item.pay) await user.click(sheet.getByRole("button", { name: "Edit what was taken" }));
  return { user, sheet };
}

const tick = (sheet: ReturnType<typeof within>, name: string) =>
  sheet.getByRole("checkbox", { name: `− ${name}` });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("payday checklist", () => {
  it("starts with what lands, and what was taken on one line", async () => {
    const { user, sheet } = await openChecklist();
    expect(sheet.getByRole("textbox", { name: "How much came in?" })).toHaveValue("10543.5");
    expect(sheet.getByText("₱3,756.50")).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Close what was taken" }));
    expect(sheet.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("writing what came in wins, until a line changes", async () => {
    const { user, sheet } = await openChecklist();
    const box = sheet.getByRole("textbox", { name: "How much came in?" });
    await user.clear(box);
    await user.type(box, "10000", { skipClick: true });
    expect(sheet.getByRole("button", { name: "Add ₱10,000" })).toBeEnabled();
    await user.click(tick(sheet, "Withholding tax"));
    expect(box).toHaveValue("10955.5");
    expect(sheet.getByRole("button", { name: "Add ₱10,955.50" })).toBeEnabled();
  });

  it("lists gross pay and every deduction ticked, and what lands in the bank", async () => {
    const { sheet } = await openChecklist();
    expect(sheet.getByRole("textbox", { name: "Gross pay" })).toHaveValue("14300");
    for (const name of ["GSIS", "PhilHealth", "Pag-IBIG", "Withholding tax", "GSIS loan (3 of 24)"])
      expect(tick(sheet, name)).toBeChecked();
    expect(sheet.getByText("₱10,543.50", { selector: "span.font-extrabold" })).toBeInTheDocument();
    // No "Is the estimate right?" step any more.
    expect(sheet.queryByText("Is the estimate right?")).not.toBeInTheDocument();
  });

  it("unticking one adds it back to what lands", async () => {
    const { user, sheet } = await openChecklist();
    await user.click(tick(sheet, "Withholding tax"));
    expect(sheet.getByRole("button", { name: "Add ₱10,955.50" })).toBeEnabled();
  });

  it("changing a contribution changes what lands, and that's what's logged", async () => {
    const { user, sheet } = await openChecklist();
    const philhealth = sheet.getByRole("textbox", { name: "PhilHealth" });
    await user.clear(philhealth);
    await user.type(philhealth, "400", { skipClick: true });
    await user.click(sheet.getByRole("button", { name: "Add ₱10,501" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", "2026-11-30", "bank", 10501, ["lp1"]);
  });

  it("an unticked salary loan isn't paid this payday", async () => {
    const { user, sheet } = await openChecklist();
    // Tick only: its amount is the loan's scheduled payment.
    expect(sheet.queryByRole("textbox", { name: "GSIS loan (3 of 24)" })).not.toBeInTheDocument();
    await user.click(tick(sheet, "GSIS loan (3 of 24)"));
    await user.click(sheet.getByRole("button", { name: "Add ₱12,043.50" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", "2026-11-30", "bank", 12043.5, []);
  });

  it("won't log while an amount doesn't add up", async () => {
    const { user, sheet } = await openChecklist();
    const gross = sheet.getByRole("textbox", { name: "Gross pay" });
    await user.clear(gross);
    await user.type(gross, "1000", { skipClick: true });
    expect(sheet.getByRole("button", { name: "Check the amounts" })).toBeDisabled();
    expect(logRecurring).not.toHaveBeenCalled();
  });

  it("adds PERA, and takes off anything else you add for this payday", async () => {
    const { user, sheet } = await openChecklist({
      ...payday,
      amount: 12543.5,
      pay: { ...payday.pay!, allowance: { name: "PERA", amount: 2000 } },
    });
    expect(sheet.getByText("₱3,756.50 · with PERA ₱2,000")).toBeInTheDocument();
    expect(sheet.getByRole("textbox", { name: "PERA" })).toHaveValue("2000");
    expect(sheet.getByRole("button", { name: "Add ₱12,543.50" })).toBeEnabled();

    await user.click(sheet.getByRole("button", { name: "+ Add another" }));
    await user.type(sheet.getByRole("textbox", { name: "What else was taken" }), "Cash advance");
    await user.tab();
    expect(sheet.getByRole("textbox", { name: "Cash advance" })).toHaveFocus();
    await user.keyboard("500");
    await user.click(sheet.getByRole("button", { name: "Add ₱12,043.50" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", "2026-11-30", "bank", 12043.5, ["lp1"]);
  });

  it("logs a payday that moved under its usual date", async () => {
    const { user, sheet } = await openChecklist({
      ...payday,
      dueOn: "2026-12-01",
      scheduledOn: "2026-11-30",
    });
    await user.click(sheet.getByRole("button", { name: "Add ₱10,543.50" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", "2026-11-30", "bank", 10543.5, ["lp1"]);
  });
});

describe("a payday with only an amount", () => {
  const plain = { ...payday, pay: undefined };

  it("asks how much came in, starting with the estimate, and where it went", async () => {
    const { user, sheet } = await openChecklist(plain);
    expect(sheet.getByRole("heading", { name: "Add your pay" })).toBeInTheDocument();
    const amount = sheet.getByRole("textbox", { name: "How much came in?" });
    expect(amount).toHaveValue("10543.5");
    expect(sheet.getByText("After: ₱10,783.50")).toBeInTheDocument();
    // Just one account: nothing to change it to.
    expect(sheet.queryByRole("button", { name: "Change account" })).not.toBeInTheDocument();
    expect(sheet.queryByRole("checkbox")).not.toBeInTheDocument();

    await user.clear(amount);
    await user.type(amount, "9800", { skipClick: true });
    await user.click(sheet.getByRole("button", { name: "Add ₱9,800" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", "2026-11-30", "bank", 9800, []);
  });

  it("goes to your payroll account unless you change it", async () => {
    const user = userEvent.setup();
    const cash = { ...bank, id: "cash", name: "Cash", type: "cash", balance: 100 } as Account;
    render(<LogButton item={plain} accounts={[cash, bank]} />);
    await user.click(screen.getByRole("button", { name: "Add pay: Payday" }));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText("Landbank Payroll")).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Change account" }));
    await user.click(sheet.getByRole("radio", { name: /Cash/ }));
    await user.click(sheet.getByRole("button", { name: "Add ₱10,543.50" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", "2026-11-30", "cash", 10543.5, []);
  });

  it("asks which account when none is the usual one", async () => {
    const user = userEvent.setup();
    render(
      <LogButton
        item={{ ...plain, accountId: null }}
        accounts={[bank, { ...bank, id: "b2", name: "GCash" }]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add pay: Payday" }));
    expect(screen.getByRole("group", { name: "Where did it go?" })).toBeInTheDocument();
  });

  it("starts blank when there's no guess, and needs an amount", async () => {
    const { user, sheet } = await openChecklist({ ...plain, amount: null });
    expect(sheet.getByRole("textbox", { name: "How much came in?" })).toHaveValue("");
    await user.click(sheet.getByRole("button", { name: "Add" }));
    expect(sheet.getByRole("alert")).toHaveTextContent("Enter how much came in.");
    expect(logRecurring).not.toHaveBeenCalled();
  });
});

describe("netOf", () => {
  it("is gross minus what's ticked and added, plus the allowance", () => {
    const texts = {
      gross: "10457",
      deductions: ["941.13", "261.43"],
      allowance: "2000",
      extras: [{ name: "Loan", amount: "1000" }],
    };
    expect(netOf(texts)).toBe(10254.44);
    expect(netOf(texts, [true, false])).toBe(10515.87);
    // Blank is ₱0, anything that isn't an amount doesn't add up.
    expect(netOf({ ...texts, extras: [{ name: "", amount: "" }] })).toBe(11254.44);
    expect(netOf({ ...texts, allowance: "abc" })).toBeNaN();
  });
});
