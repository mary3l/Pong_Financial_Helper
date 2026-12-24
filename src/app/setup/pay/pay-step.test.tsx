import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  saveAllowance,
  savePayThatVaries,
  savePayrollSettings,
  setEmployment,
  setPaydayWallet,
} from "@/app/payroll-actions";
import { setStudentMode, startAsStudent } from "@/app/student-actions";
import type { Account } from "@/lib/data";
import { PayStep } from "./pay-step";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/payroll-actions", () => ({
  saveAllowance: vi.fn(async () => ({})),
  savePayThatVaries: vi.fn(async () => ({})),
  savePayrollSettings: vi.fn(async () => ({})),
  setEmployment: vi.fn(async () => ({})),
  setPaydayWallet: vi.fn(async () => ({})),
}));
vi.mock("@/app/student-actions", () => ({
  setStudentMode: vi.fn(async () => ({})),
  startAsStudent: vi.fn(async () => ({})),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const today = "2026-12-03";
const next = { employee: "/setup/deductions", other: "/setup/credit" };
const wallet = (id: string, name: string, type = "bank") =>
  ({ id, name, type, balance: 100, currency: "PHP", archived: false }) as Account;
const accounts = [wallet("cash", "Cash", "cash"), wallet("bank", "Payroll account")];

function start(props: Partial<React.ComponentProps<typeof PayStep>> = {}) {
  const user = userEvent.setup();
  render(<PayStep today={today} next={next} accounts={accounts} {...props} />);
  return {
    user,
    pick: (name: string | RegExp) => user.click(screen.getByRole("button", { name })),
    next: () => user.click(screen.getByRole("button", { name: /^(Next|Done)$/ })),
    asks: (name: string) => expect(screen.getByRole("heading", { name })).toBeInTheDocument(),
    type: async (name: string, value: string) => {
      const field = screen.getByRole("textbox", { name });
      await user.clear(field);
      await user.type(field, value, { skipClick: true });
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PayStep: one question at a time", () => {
  it("asks how you get money first, with nothing picked for you", async () => {
    const s = start();
    s.asks("How do you get money?");
    for (const name of ["Government employee", "Student", "No regular pay"])
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
    await s.next();
    expect(screen.getByRole("alert")).toHaveTextContent("Pick how you get money.");
  });

  it("takes a weekly salary with PERA through to what's taken from it", async () => {
    const s = start();
    await s.pick("Government employee");
    await s.next();
    s.asks("How often are you paid?");
    await s.pick(/^Weekly/);
    await s.next();
    s.asks("How is your pay set?");
    await s.pick(/^Fixed monthly salary/);
    await s.next();
    s.asks("When is your payday?");
    expect(screen.getByLabelText("Payday")).toHaveValue("5"); // Friday
    await s.next();
    s.asks("What's your monthly salary?");
    expect(screen.getByText("Before deductions, without PERA.")).toBeInTheDocument();
    await s.next();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your monthly salary.");
    await s.type("Monthly salary", "20914");
    await s.next();
    s.asks("Do you get PERA?");
    await s.next();
    expect(screen.getByRole("alert")).toHaveTextContent("Pick yes or no.");
    await s.pick("Yes");
    expect(screen.getByRole("textbox", { name: "PERA each month" })).toHaveValue("2000");
    await s.next();
    s.asks("Where does your pay go?");
    await s.pick(/^Payroll account/);
    await s.next();

    expect(savePayrollSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        monthlyPay: 20914,
        dailyRate: 950.64,
        frequency: "weekly",
        cutoffWeekday: 1,
        paySss: false,
      }),
      null,
      expect.objectContaining({ frequency: "weekly", day1: 5, weeks: null }),
    );
    expect(setEmployment).toHaveBeenCalledWith("government");
    expect(saveAllowance).toHaveBeenCalledWith(2000);
    expect(setPaydayWallet).toHaveBeenCalledWith("bank");
    expect(push).toHaveBeenCalledWith("/setup/deductions");
  });

  it("paid every work day is per day or changes, never a monthly salary", async () => {
    const s = start({ accounts: [] });
    await s.pick("Daily-paid, no contributions");
    await s.next();
    await s.pick(/^Every work day/);
    await s.next();
    expect(screen.queryByRole("button", { name: /^Fixed monthly/ })).not.toBeInTheDocument();
    await s.pick(/^Per day I work/);
    await s.next();
    await s.next();
    s.asks("How much are you paid a day?");
    await s.type("Daily rate", "620");
    // No PERA question, and no account to pick: that's the last one.
    await s.next();
    expect(savePayrollSettings).toHaveBeenCalledWith(
      expect.objectContaining({ dailyRate: 620, monthlyPay: null, frequency: "daily" }),
      null,
      expect.objectContaining({ frequency: "daily" }),
    );
    expect(saveAllowance).not.toHaveBeenCalled();
    expect(setPaydayWallet).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/setup/credit");
  });

  it("pay that changes each time only needs the payday", async () => {
    const s = start();
    await s.pick("Self-employed");
    await s.next();
    await s.pick(/^Twice a month/);
    await s.next();
    await s.pick(/^It changes each time/);
    await s.next();
    s.asks("When are your paydays?");
    await s.next();
    s.asks("How much do you usually get?");
    await s.next();
    await s.next();
    expect(savePayThatVaries).toHaveBeenCalledWith(
      expect.objectContaining({ frequency: "twice_monthly", day1: 15, day2: 30 }),
      null,
    );
    expect(savePayrollSettings).not.toHaveBeenCalled();
    expect(setPaydayWallet).toHaveBeenCalledWith("cash");
    expect(push).toHaveBeenCalledWith("/setup/credit");
  });

  it("Back keeps what you answered, and stops on an error from saving", async () => {
    const s = start();
    await s.pick("Private employee");
    await s.next();
    await s.pick("‹ Back");
    expect(screen.getByRole("button", { name: "Private employee" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await s.next();
    await s.pick(/^Monthly/);
    await s.next();
    await s.pick(/^Fixed monthly salary/);
    await s.next();
    await s.next();
    await s.type("Monthly salary", "30000");
    await s.next();
    s.asks("Do you get an allowance?");
    await s.pick("No");
    await s.next();
    vi.mocked(savePayrollSettings).mockResolvedValueOnce({ error: "Couldn't save that." });
    await s.next();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save that.");
    expect(setEmployment).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("on the Pay page there's no Student, Skip or going elsewhere", async () => {
    const onDone = vi.fn();
    const s = start({
      next: undefined,
      onDone,
      payday: { frequency: "weekly", day1: 4, day2: null, accountId: "bank", amount: 15000 },
    });
    expect(screen.queryByRole("button", { name: "Student" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Skip for now" })).not.toBeInTheDocument();
    await s.pick("Self-employed");
    await s.next();
    expect(screen.getByRole("button", { name: /^Weekly/ })).toHaveAttribute("aria-pressed", "true");
    await s.next();
    await s.pick(/^It changes each time/);
    await s.next();
    expect(screen.getByLabelText("Payday")).toHaveValue("4");
    await s.next();
    expect(screen.getByRole("textbox", { name: "Usual pay" })).toHaveValue("15000");
    await s.next();
    expect(screen.getByRole("button", { name: /^Payroll account/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await s.next();
    expect(savePayThatVaries).toHaveBeenCalledWith(expect.anything(), 15000);
    expect(onDone).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("PayStep: students", () => {
  it("asks only for the next allowance, then goes on to what they owe", async () => {
    const s = start();
    await s.pick("Student");
    await s.next();
    await s.user.type(screen.getByLabelText("Next allowance"), "2026-12-10");
    await s.next();
    expect(startAsStudent).toHaveBeenCalledWith("2026-12-10");
    expect(push).toHaveBeenCalledWith("/setup/credit");
    expect(savePayrollSettings).not.toHaveBeenCalled();
  });

  it("can leave the date blank", async () => {
    const s = start();
    await s.pick("Student");
    await s.next();
    await s.next();
    expect(startAsStudent).toHaveBeenCalledWith(null);
  });

  it("keeps the choice you made, coming back to this step", async () => {
    const s = start({ student: { student: true, nextAllowanceOn: "2026-12-10" } });
    expect(screen.getByRole("button", { name: "Student" })).toHaveAttribute("aria-pressed", "true");
    await s.next();
    expect(screen.getByLabelText("Next allowance")).toHaveValue("2026-12-10");
  });

  it("turns student mode off when you pick something else", async () => {
    const s = start({ student: { student: true, nextAllowanceOn: null } });
    await s.pick("No regular pay");
    await s.next();
    expect(setStudentMode).toHaveBeenCalledWith(false);
    expect(setEmployment).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/setup/credit");
  });
});
