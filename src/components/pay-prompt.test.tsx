import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { savePayMonth } from "@/app/payroll-actions";
import { logRecurring, undoPayday } from "@/app/plan-actions";
import type { Account, MonthPayday } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { NOT_YET_COOKIE, saidNotYet } from "@/lib/pay-prompt";
import { DidPayComeIn } from "./pay-prompt";
import { PayMonthSheet } from "./pay-month-sheet";
import { Toaster } from "./toast";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/payroll-actions", () => ({ savePayMonth: vi.fn(async () => ({})) }));
vi.mock("@/app/plan-actions", () => ({
  logRecurring: vi.fn(async () => ({ transactionId: "t1" })),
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
    render(
      <>
        <DidPayComeIn item={item} label="Week 1" accounts={[bank]} today={today} {...props} />
        <Toaster />
      </>,
    );
  const sheet = () => within(screen.getByRole("dialog", { name: "Did your pay come in?" }));

  it("opens by itself with this week's estimate, and adds it", async () => {
    const user = userEvent.setup();
    ask();
    expect(sheet().getByText("Payday · Friday, Feb 5")).toBeInTheDocument();
    expect(sheet().getAllByRole("textbox")).toHaveLength(1);
    expect(sheet().getByRole("textbox", { name: "How much came in?" })).toHaveValue("6470");
    expect(
      sheet().getByText("The estimate for week 1. Tap to write your own."),
    ).toBeInTheDocument();
    expect(sheet().getByText("After: ₱9,670")).toBeInTheDocument();
    await user.click(sheet().getByRole("button", { name: "Add ₱6,470" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", today, "bank", 6470, []);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("₱6,470 added");
  });

  it("adds the amount you write instead", async () => {
    const user = userEvent.setup();
    ask();
    const box = sheet().getByRole("textbox", { name: "How much came in?" });
    await user.clear(box);
    await user.type(box, "6150.50", { skipClick: true });
    expect(sheet().getByText("The estimate for week 1 was ₱6,470.")).toBeInTheDocument();
    expect(sheet().getByText("After: ₱9,350.50")).toBeInTheDocument();
    await user.click(sheet().getByRole("button", { name: "Add ₱6,150.50" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", today, "bank", 6150.5, []);
  });

  it("starts blank when there's no estimate, and names the payday", async () => {
    const user = userEvent.setup();
    const { unmount } = ask({
      item: { ...item, amount: null, pay: { gross: 0, deductions: [{ name: "GSIS", amount: 9 }] } },
    });
    expect(sheet().getByRole("textbox", { name: "How much came in?" })).toHaveValue("");
    await user.click(sheet().getByRole("button", { name: "Add" }));
    expect(sheet().getByRole("alert")).toHaveTextContent("Enter how much came in.");
    unmount();
    ask({ label: "1st payday" });
    expect(sheet().getByText(/^The estimate for the 1st payday\./)).toBeInTheDocument();
  });

  it("the message's Undo takes it back out, without asking again today", async () => {
    const user = userEvent.setup();
    ask();
    await user.click(sheet().getByRole("button", { name: "Add ₱6,470" }));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undoPayday).toHaveBeenCalledWith("t1");
    expect(document.cookie).toContain(NOT_YET_COOKIE);
    expect(screen.getByRole("status")).toHaveTextContent("Your pay was taken back out");
  });

  it.each(["Not yet", "Close"])("%s puts it away until tomorrow", async (name) => {
    const user = userEvent.setup();
    ask();
    await user.click(sheet().getByRole("button", { name }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalledOnce();
    const cookie = document.cookie.split(`${NOT_YET_COOKIE}=`)[1];
    expect(saidNotYet(cookie, item.key, today)).toBe(true);
    expect(saidNotYet(decodeURIComponent(cookie), item.key, today)).toBe(true);
    expect(saidNotYet(cookie, item.key, "2027-02-06")).toBe(false);
    expect(saidNotYet(cookie, "payday|pay|2027-02-12", today)).toBe(false);
    expect(saidNotYet(undefined, item.key, today)).toBe(false);
  });

  it("stays closed when there's no account to add it to", () => {
    ask({ accounts: [] });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

const january: MonthPayday[] = [
  { date: "2027-01-01", label: "Week 1", amount: 5576 },
  { date: "2027-01-08", label: "Week 2", amount: 3577.47 },
  { date: "2027-01-15", label: "Week 3", amount: 3576 },
  { date: "2027-01-22", label: "Week 4", amount: 3576 },
  { date: "2027-01-29", label: "Week 5", amount: 3576 },
];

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

  it("changes one week, and leaves a blank one without pay", async () => {
    const user = userEvent.setup();
    render(
      <PayMonthSheet month="2027-01" paydays={january} today="2027-01-01" onClose={vi.fn()} />,
    );
    const sheet = within(screen.getByRole("dialog", { name: "January only" }));
    const week = (n: number) => sheet.getByRole("textbox", { name: new RegExp(`^Week ${n}`) });
    await user.clear(week(3));
    await user.type(week(3), "3076", { skipClick: true });
    expect(sheet.getByText("₱19,381.47")).toBeInTheDocument();
    await user.clear(week(5));
    await user.click(sheet.getByRole("button", { name: "Save" }));
    expect(savePayMonth).toHaveBeenCalledWith("2027-01", [5576, 3577.47, 3076, 3576, 0]);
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
