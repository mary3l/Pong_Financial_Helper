import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addDeduction,
  saveAllowance,
  saveCutoff,
  savePayMonth,
  savePayThatVaries,
  savePayrollSettings,
  setEmployment,
  updateDeduction,
} from "@/app/payroll-actions";
import { logRecurring, undoPayday } from "@/app/plan-actions";
import type { Account, PaydayRow } from "@/lib/data";
import {
  cutoffContaining,
  cutoffRuleOf,
  paySummary,
  paydaysIn,
  type PayrollRecords,
} from "@/lib/payroll";
import { EstimatedPay } from "./estimated-pay";
import { PayrollManager } from "./payroll-manager";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/app/payroll-actions", () =>
  Object.fromEntries(
    [
      "addDeduction",
      "deleteDeduction",
      "removeCutoffChange",
      "removePayChange",
      "saveAllowance",
      "saveContributionAmounts",
      "saveCutoff",
      "saveCutoffChange",
      "savePayMonth",
      "savePayThatVaries",
      "savePayrollSettings",
      "setContributionDay",
      "setEmployment",
      "setPaydayWallet",
      "updateDeduction",
    ].map((name) => [name, vi.fn(async () => ({}))]),
  ),
);
vi.mock("@/app/plan-actions", () => ({
  logRecurring: vi.fn(async () => ({})),
  logPlanned: vi.fn(async () => ({})),
  undoPayday: vi.fn(async () => ({})),
}));
vi.mock("@/app/student-actions", () => ({ setStudentMode: vi.fn(), startAsStudent: vi.fn() }));
vi.mock("@/app/credit-actions", () => ({ payInstallments: vi.fn(), undoInstallment: vi.fn() }));
vi.mock("@/app/people-actions", () => ({ settlePerson: vi.fn() }));
vi.mock("@/app/transaction-actions", () => ({ deleteTransaction: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    "aria-label": label,
  }: {
    href: string;
    children: React.ReactNode;
    "aria-label"?: string;
  }) => (
    <a href={href} aria-label={label}>
      {children}
    </a>
  ),
}));

const bank = {
  id: "bank",
  name: "Payroll account",
  type: "bank",
  balance: 3200,
  currency: "PHP",
  archived: false,
  purpose: "spending",
} as Account;
const fridays = { frequency: "weekly" as const, day1: 5, day2: null };
const kinsenas = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };
const salaried = (frequency: "weekly" | "twice_monthly" = "weekly"): PayrollRecords => ({
  settings: {
    monthlyPay: 20914,
    dailyRate: 950.64,
    hoursPerDay: 8,
    startTime: "08:00",
    overtimeRate: 1,
    monthlyBase: null,
    startedOn: null,
    paySss: false,
    payPhilhealth: false,
    payPagibig: false,
    payTax: false,
    sssAmount: null,
    philhealthAmount: null,
    pagibigAmount: null,
    frequency,
    employment: "government",
    allowance: 2000,
  },
  days: [],
  overtime: [],
  deductions: [{ id: "g", name: "GSIS", kind: "gsis", amount: 3032.53, taken: "each" }],
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Estimated Pay", () => {
  const today = "2027-02-12";
  const row = (n: number, date: string, amount: number, extra: Partial<PaydayRow> = {}) =>
    ({
      date,
      dueOn: date,
      label: `Week ${n}`,
      amount,
      receipt: null,
      allowance: null,
      canAdd: false,
      item: {
        key: `payday|pay|${date}`,
        kind: "payday",
        flow: "in",
        id: "pay",
        name: "Payday",
        amount,
        dueOn: date,
        accountId: "bank",
        category: "salary",
        estimate: true,
        transactionId: null,
      },
      ...extra,
    }) as PaydayRow;
  const rows = [
    row(1, "2027-02-05", 6470, {
      allowance: "PERA",
      receipt: { transactionId: "t1", amount: 6470, accountId: "bank", occurredOn: "2027-02-05" },
    }),
    row(2, "2027-02-12", 4471.47, { canAdd: true }),
    row(3, "2027-02-19", 4470),
    row(4, "2027-02-26", 4470),
  ];
  const show = (props: Partial<React.ComponentProps<typeof EstimatedPay>> = {}) =>
    render(
      <EstimatedPay
        title="February"
        previous="/payroll?month=2027-01"
        next="/payroll?month=2027-03"
        rows={rows}
        summary={paySummary(salaried(), fridays, paydaysIn("2027-02", fridays), today)}
        allowanceName="PERA"
        month="2027-02"
        typed={false}
        note={null}
        accounts={[bank]}
        today={today}
        {...props}
      />,
    );

  it("shows how it's worked out, each payday, and the total", () => {
    show();
    const how = screen.getByLabelText("How it's worked out");
    expect(how).toHaveTextContent(
      "Salary₱20,914− Taken from your pay₱3,032.53÷ 4 paydays₱4,470+ PERA on the 1st payday₱2,000",
    );
    const list = within(screen.getByRole("region", { name: "February" }));
    expect(list.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Week 1✓ ReceivedFeb 5 · with PERA₱6,470",
      "Week 2TodayFeb 12₱4,471.47Add",
      "Week 3Feb 19₱4,470",
      "Week 4Feb 26₱4,470",
    ]);
    expect(list.getByText("₱19,881.47")).toBeInTheDocument();
    expect(list.getByRole("link", { name: "Next paydays" })).toHaveAttribute(
      "href",
      "/payroll?month=2027-03",
    );
  });

  it("adds a payday that came in", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Add pay: Week 2, Feb 12" }));
    await user.click(screen.getByRole("button", { name: "Add ₱4,471.47" }));
    expect(logRecurring).toHaveBeenCalledWith("pay", "2027-02-12", "bank", 4471.47, []);
  });

  it("opens one that's received, to edit or undo", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /^Week 1/ }));
    const sheet = within(screen.getByRole("dialog", { name: "Week 1" }));
    expect(sheet.getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/activity/t1");
    await user.click(sheet.getByRole("button", { name: "Undo" }));
    expect(undoPayday).toHaveBeenCalledWith("t1");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("edits the month, keeping the week that came in", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const sheet = within(screen.getByRole("dialog", { name: "February only" }));
    await user.clear(sheet.getByRole("textbox", { name: /^Week 4/ }));
    await user.click(sheet.getByRole("button", { name: "Save" }));
    expect(savePayMonth).toHaveBeenCalledWith("2027-02", [6470, 4471.47, 4470, 0]);
  });

  it("has nothing to edit or work out when your pay changes each time", () => {
    show({
      summary: null,
      month: null,
      rows: [
        row(1, "2027-02-15", 15000, { label: "Payday" }),
        row(2, "2027-02-19", 0, { item: null }),
      ],
      note: "Your last pay was ₱15,000, so Pong uses that as a guess.",
    });
    expect(screen.queryByLabelText("How it's worked out")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Your last pay was ₱15,000/)).toBeInTheDocument();
    expect(screen.getByText("No pay")).toBeInTheDocument();
  });

  it("per day: the days and the rate", () => {
    const perDay = salaried("twice_monthly");
    perDay.settings = { ...perDay.settings, monthlyPay: null, dailyRate: 620, allowance: 0 };
    perDay.deductions = [];
    show({
      month: null,
      summary: paySummary(perDay, kinsenas, paydaysIn("2027-03", kinsenas), today),
    });
    expect(screen.getByLabelText("How it's worked out")).toHaveTextContent("20 days × ₱620₱12,400");
  });
});

describe("under Estimated Pay", () => {
  const today = "2027-02-24";
  function show(
    records: PayrollRecords | null = salaried("twice_monthly"),
    schedule: typeof fridays | typeof kinsenas | null = kinsenas,
  ) {
    const user = userEvent.setup();
    render(
      <PayrollManager
        today={today}
        period={cutoffContaining(
          today,
          cutoffRuleOf({ ...records?.settings, frequency: schedule?.frequency }),
        )}
        records={records}
        missing={false}
        payday={schedule && { ...schedule, accountId: "bank", amount: 15000 }}
        contributionDays={{}}
        accounts={[bank]}
      />,
    );
    return user;
  }
  const card = (name: string) =>
    within(screen.getByRole("heading", { name }).closest("section") as HTMLElement);

  it("works out the net pay of the days on screen, leave included", async () => {
    const user = show();
    const days = card("Your days");
    // Half of ₱20,914 − ₱1,516.27 (half of what's taken) + PERA, paid Mar 15.
    expect(days.getByText("= Net pay, Mar 15")).toBeInTheDocument();
    expect(days.getByText("₱10,940.73")).toBeInTheDocument();

    await user.click(days.getByRole("button", { name: /^Wed, Feb 17/ }));
    const sheet = within(screen.getByRole("dialog"));
    await user.click(sheet.getByRole("button", { name: "Leave" }));
    expect(days.getByText("− 1 day absent")).toBeInTheDocument();
    expect(days.getByText("₱9,990.09")).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Paid leave" }));
    expect(days.getByText("₱10,940.73")).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "Save" }));
    expect(vi.mocked(saveCutoff).mock.calls[0][0].days[1]).toMatchObject({
      date: "2027-02-17",
      status: "leave",
      paid: true,
    });
    expect(days.getByRole("status")).toHaveTextContent("Your Mar 15 payday is now ₱10,940.73.");
  });

  it("a week of a salary is the salary ÷ the month's paydays", async () => {
    // Feb 22–28, paid Mar 5, the first of four in March.
    show(salaried("weekly"), fridays);
    const days = card("Your days");
    expect(days.getByText("Salary ÷ 4 paydays")).toBeInTheDocument();
    expect(days.getByText("= Net pay, Mar 5")).toBeInTheDocument();
    expect(days.getByText("₱6,470")).toBeInTheDocument();
  });

  it("says when you typed that payday's amount", () => {
    const records = salaried("weekly");
    records.months = { "2027-03": [6000, 4471.47, 4470, 4470] };
    show(records, fridays);
    expect(card("Your days").getByText("The amount you typed for this payday")).toBeInTheDocument();
    expect(card("Your days").getAllByText("₱6,000")).toHaveLength(2);
  });

  it("asks before a job change removes an amount you typed", async () => {
    const user = show();
    const setup = card("Pay setup");
    await user.click(setup.getByRole("button", { name: "Private employee" }));
    const ask = within(screen.getByRole("alertdialog"));
    expect(ask.getByText(/GSIS \(₱3,032.53\)/)).toBeInTheDocument();
    await user.click(ask.getByRole("button", { name: "Cancel" }));
    expect(setEmployment).not.toHaveBeenCalled();
    await user.click(setup.getByRole("button", { name: "Private employee" }));
    await user.click(screen.getByRole("button", { name: "Change and remove" }));
    expect(setEmployment).toHaveBeenCalledWith("private");
  });

  it("changes jobs right away when nothing typed is lost, and asks if you never said", async () => {
    const records = salaried("twice_monthly");
    records.settings.employment = undefined;
    records.deductions = [];
    const user = show(records);
    expect(screen.getByText("How do you earn?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Self-employed" }));
    expect(setEmployment).toHaveBeenCalledWith("self");
  });

  it("leaves a contribution blank for Pong's estimate, and picks when it's taken", async () => {
    const user = show();
    await user.click(screen.getByRole("button", { name: "Change GSIS" }));
    const amount = screen.getByRole("textbox", { name: "Each month" });
    await user.clear(amount);
    expect(screen.getByText("Blank: ₱1,882.26, Pong's estimate.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Last payday of the month" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateDeduction).toHaveBeenCalledWith("g", "GSIS", null, "gsis", "last");

    await user.click(
      screen.getByRole("button", { name: "Add a contribution taken from your pay" }),
    );
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Union");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("Enter how much your office takes each month.")).toBeInTheDocument();
    expect(addDeduction).not.toHaveBeenCalled();
  });

  it("Pay setup saves PERA with your pay, and can switch to pay that changes", async () => {
    const user = show();
    await user.click(card("Pay setup").getByRole("button", { name: "Edit" }));
    const sheet = within(screen.getByRole("dialog", { name: "Pay setup" }));
    // Employees don't pay their own contributions.
    expect(sheet.queryByText("Contributions you pay yourself")).not.toBeInTheDocument();
    const pera = sheet.getByRole("textbox", { name: /^PERA each month/ });
    await user.clear(pera);
    await user.click(sheet.getByRole("button", { name: "Save" }));
    expect(savePayrollSettings).toHaveBeenCalledWith(
      expect.objectContaining({ monthlyPay: 20914 }),
      "2027-02-16",
      expect.objectContaining({ frequency: "twice_monthly" }),
    );
    expect(saveAllowance).toHaveBeenCalledWith(0);

    await user.click(card("Pay setup").getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Changes" }));
    expect(screen.queryByLabelText("Hours per day")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(savePayThatVaries).toHaveBeenCalledWith(
      expect.objectContaining({ frequency: "twice_monthly" }),
      15000,
    );
  });

  it("pay that changes each time has no days or deductions", () => {
    const records = salaried("twice_monthly");
    records.settings.varies = true;
    show(records);
    expect(screen.queryByRole("heading", { name: "Your days" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Taken from your pay" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Changes each time/)).toBeInTheDocument();
  });

  it("starts with the setup questions when there's no pay yet", async () => {
    show(null, null);
    expect(screen.getByRole("heading", { name: "How do you get money?" })).toBeInTheDocument();
  });

  it("only a payday: the questions are behind Edit", async () => {
    const user = show(null, kinsenas);
    expect(
      screen.queryByRole("heading", { name: "How do you get money?" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("heading", { name: "How do you get money?" })).toBeInTheDocument();
  });
});
