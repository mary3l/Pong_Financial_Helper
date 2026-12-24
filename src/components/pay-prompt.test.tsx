import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { savePayMonth } from "@/app/payroll-actions";
import { logRecurring, undoPayday } from "@/app/plan-actions";
import type { Account, MonthPayday } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { NOT_YET_COOKIE, saidNotYet } from "@/lib/pay-prompt";
import { CheckPayMonth, DidPayComeIn, PayReceived } from "./pay-prompt";
import { PayMonthSheet } from "./pay-month-sheet";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/payroll-actions", () => ({ savePayMonth: vi.fn(async () => ({})) }));
vi.mock("@/app/plan-actions", () => ({
  logRecurring: vi.fn(async () => ({})),
  logPlanned: vi.fn(async () => ({})),
  undoPayday: vi.fn(async () => ({})),
}));
vi.mock("@/app/credit-actions", () => ({ payInstallments: vi.fn(), undoInstallment: vi.fn() }));
vi.mock("@/app/people-actions", () => ({ settlePerson: vi.fn() }));
vi.mock("@/app/transaction-actions", () => ({ deleteTransaction: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const today = "2027-02-05";
const bank = {
  id: "bank",
  name: "Payroll account",
  type: "bank",
  balance: 3200,
  currency: "PHP",
  archived: false,
  purpose: "spending",
} as Account;
const item: ForecastItem = {
  key: "payday|pay|2027-02-05",
  kind: "payday",
  flow: "in",
  id: "pay",
  name: "Payday",
  amount: 6470,
  dueOn: today,
  accountId: "bank",
  category: "salary",
  estimate: true,
  transactionId: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  document.cookie = `${NOT_YET_COOKIE}=; path=/; max-age=0`;
});

describe("Did your pay come in?", () => {
  const ask = (props = {}) =>
    render(<DidPayComeIn item={item} label="Week 1" accounts={[bank]} today={today} {...props} />);

  it("shows the estimate, then adds it to the account you pick", async () => {
    const user = userEvent.setup();
    ask();
    expect(screen.getByText("Payday · Friday, Feb 5")).toBeInTheDocument();
    expect(screen.getByText("Estimated, week 1")).toBeInTheDocument();
    expect(screen.getByText("₱6,470")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, add it" }));
    const sheet = within(screen.getByRole("dialog"));
    expect(sheet.getByText("After: ₱9,670")).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Add ₱6,470" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", today, "bank", 6470, []);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Not yet puts it away until tomorrow", async () => {
    const user = userEvent.setup();
    ask();
    await user.click(screen.getByRole("button", { name: "Not yet" }));
    expect(screen.queryByText("Did your pay come in?")).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalledOnce();
    const cookie = document.cookie.split(`${NOT_YET_COOKIE}=`)[1];
    expect(saidNotYet(cookie, item.key, today)).toBe(true);
    expect(saidNotYet(decodeURIComponent(cookie), item.key, today)).toBe(true);
    expect(saidNotYet(cookie, item.key, "2027-02-06")).toBe(false);
    expect(saidNotYet(cookie, "payday|pay|2027-02-12", today)).toBe(false);
    expect(saidNotYet(undefined, item.key, today)).toBe(false);
  });

  it("asks without an amount when there's no guess, and for an account when there's none", () => {
    ask({ item: { ...item, amount: null }, label: "Payday", accounts: [] });
    expect(screen.queryByText(/₱/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add an account first" })).toHaveAttribute(
      "href",
      "/money",
    );
  });
});

const january: MonthPayday[] = [
  { date: "2027-01-01", label: "Week 1", amount: 5576 },
  { date: "2027-01-08", label: "Week 2", amount: 3577.47 },
  { date: "2027-01-15", label: "Week 3", amount: 3576 },
  { date: "2027-01-22", label: "Week 4", amount: 3576 },
  { date: "2027-01-29", label: "Week 5", amount: 3576 },
];

describe("Anything different this month?", () => {
  it("No saves that Pong's are right", async () => {
    const user = userEvent.setup();
    render(<CheckPayMonth month="2027-01" paydays={january} today="2026-12-30" />);
    expect(screen.getByRole("heading", { name: "Your January 2027 pay" })).toBeInTheDocument();
    expect(screen.getByText("5 paydays · first one on Friday, Jan 1")).toBeInTheDocument();
    expect(screen.getByText("₱19,881.47")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "No, it's right" }));
    expect(savePayMonth).toHaveBeenCalledWith("2027-01", null);
  });

  it("Yes opens the month's amounts: change one, leave one blank", async () => {
    const user = userEvent.setup();
    render(<CheckPayMonth month="2027-01" paydays={january} today="2027-01-01" />);
    await user.click(screen.getByRole("button", { name: "Yes, change it" }));
    const sheet = within(screen.getByRole("dialog", { name: "January only" }));
    const week = (n: number) => sheet.getByRole("textbox", { name: new RegExp(`^Week ${n}`) });
    await user.clear(week(3));
    await user.type(week(3), "3076", { skipClick: true });
    expect(sheet.getByText("₱19,381.47")).toBeInTheDocument();
    await user.clear(week(5));
    await user.click(sheet.getByRole("button", { name: "Save" }));
    expect(savePayMonth).toHaveBeenCalledWith("2027-01", [5576, 3577.47, 3076, 3576, 0]);
  });
});

describe("PayMonthSheet", () => {
  it("keeps weeks that came in, and can go back to Pong's computation", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <PayMonthSheet
        month="2027-01"
        paydays={[{ ...january[0], amount: 5500, received: true }, ...january.slice(1)]}
        today="2027-01-05"
        typed
        onClose={onClose}
      />,
    );
    expect(screen.getAllByRole("textbox")).toHaveLength(4);
    expect(screen.getByText("✓ Received")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(savePayMonth).toHaveBeenCalledWith("2027-01", [5500, 3577.47, 3576, 3576, 3576]);
    await user.click(screen.getByRole("button", { name: "Back to Pong's computation" }));
    expect(savePayMonth).toHaveBeenLastCalledWith("2027-01", null);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("stays open with the reason when it can't be saved", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.mocked(savePayMonth).mockResolvedValueOnce({
      error: "To change a month's pay, run step 35.",
    });
    render(
      <PayMonthSheet month="2027-01" paydays={january} today="2027-01-01" onClose={onClose} />,
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("run step 35");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Pay received", () => {
  it("shows the balance now and the next payday, and can be undone", async () => {
    const user = userEvent.setup();
    render(
      <PayReceived
        item={item}
        receipt={{ transactionId: "t1", amount: 6470, accountId: "bank", occurredOn: today }}
        next={{ ...item, dueOn: "2027-02-12", amount: 4471.47 }}
        accounts={[{ ...bank, balance: 9670 }]}
        today={today}
      />,
    );
    expect(screen.getByRole("heading", { name: /Pay received/ })).toBeInTheDocument();
    expect(screen.getByText("Now ₱9,670")).toBeInTheDocument();
    expect(screen.getByText("+₱6,470")).toBeInTheDocument();
    expect(screen.getByText("Next: Feb 12, about ₱4,471.47")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undoPayday).toHaveBeenCalledWith("t1");
  });
});
