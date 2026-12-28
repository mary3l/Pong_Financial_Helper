import "server-only";
import { connection } from "next/server";
import { cache } from "react";
import {
  HISTORY_MONTHS,
  bnplCap,
  estimateMonth,
  type BnplCap,
  type MoneyHistory,
} from "@/lib/bnpl";
import { subcategoryOptions, type UserCategory } from "@/lib/categories";
import type { Goal } from "@/lib/insights";
import {
  addDays,
  dateInMonth,
  daysBetween,
  formatShortDay,
  monthContaining,
  today as getToday,
} from "@/lib/dates";
import {
  LATE_BILL_DAYS,
  scheduledItems,
  sortItems,
  type ForecastItem,
  type ScheduleInputs,
} from "@/lib/forecast";
import { getUsdRate, type UsdRate } from "@/lib/fx";
import type { Wish } from "@/lib/wishlist";
import { onCardBills } from "@/lib/installments";
import { asLineBills } from "@/lib/line-bills";
import { budgetPeriod, type BudgetPeriod } from "@/lib/budget-plan";
import type { PriceMemory } from "@/lib/grocery";
import type { ListItem } from "@/lib/grocery-list";
import {
  countsAsSpending,
  isCurrency,
  isInterestPayout,
  isSpendable,
  isWalletPurpose,
  pesoTotal,
  roundCents,
  type AccountType,
  type Currency,
  type InterestPayout,
  type TransactionType,
  type WalletPurpose,
} from "@/lib/money";
import { USUAL_DAYS, billCycles, type CapLine, type PlanRules } from "@/lib/payment-plan";
import { getStudentMode } from "@/lib/auth";
import { planRulesFor, upcomingAllowance } from "@/lib/student";
import {
  isEmployment,
  paydayLabel,
  paydayAmounts,
  salaryLoansOf,
  resolveDeductions,
  type DeductionKind,
  type DeductionTaken,
  type PayrollRecords,
  type SalaryLoan,
  type SavedDeduction,
} from "@/lib/payroll";
import { offBill } from "@/lib/off-bill";
import { personItems, type EntryKind, type Person } from "@/lib/people";
import { nextOccurrence, occurrences, type Frequency } from "@/lib/schedule";
import { FROM_PAY } from "@/lib/server-writes";
import { createClient } from "@/lib/supabase/server";

// Reads for the signed-in user. Row-level security limits every query to the
// user's own rows. These read cookies, so callers must sit behind <Suspense>.

export type Account = {
  id: string;
  name: string;
  type: AccountType;
  startingBalance: number;
  /** Below 0 on a credit line or loan: what you owe. */
  balance: number;
  /** Credit lines only. */
  creditLimit: number | null;
  /** Credit lines: the day of the month the bill is due. */
  dueDay: number | null;
  /** Credit lines: the day the statement closes (migration 0019). Null: not saved. */
  cutoffDay: number | null;
  /** Credit lines: a revolving credit card, or BNPL (migration 0026). Missing: BNPL. */
  creditKind?: "bnpl" | "card";
  archived: boolean;
  /** Cash, bank and e-wallets: what the money is for. Only "spending" counts in Safe to spend. */
  purpose: WalletPurpose;
  /** Banks and e-wallets that pay daily interest: % a year. */
  interestRate: number | null;
  /** When the current rate was set: interest estimates start here. */
  interestSince: string | null;
  /** When the bank credits it: daily (MariBank) or on the 1st (GoTyme Go Save). */
  interestPayout: InterestPayout;
  /** A savings target, like a GoTyme GoalSave (migration 0016). */
  goalAmount: number | null;
  /** The goal's deadline, if it has one. */
  goalDate: string | null;
  /** Balance and transactions are in this currency (migration 0017). */
  currency: Currency;
  /**
   * USD wallets: pesos per US$1 it's worth now, to count it in pesos. Today's
   * rate when a feed answers, else `boughtAt`. Null for pesos.
   */
  fxRate: number | null;
  /** USD wallets: the rate you got for these dollars, on average. What the gain is measured from. */
  boughtAt: number | null;
  /** USD wallets valued at today's rate: the day the feed last updated. Null when using `boughtAt`. */
  fxAsOf: string | null;
  /** Time deposits: the day it matures. */
  maturesOn: string | null;
};

export type Transaction = {
  id: string;
  type: TransactionType;
  amount: number;
  accountId: string;
  toAccountId: string | null;
  /** A transfer between pesos and dollars: what landed, in the destination's currency (migration 0017). */
  toAmount: number | null;
  category: string | null;
  /** Typed in Add, like "Jeep" under Transpo (migration 0015). */
  subcategory: string | null;
  note: string | null;
  occurredOn: string;
  /** When it was logged (an ISO timestamp); shown as the time of day. */
  createdAt: string | null;
  /** "15:42", the time of day it happened, when picked in Add / Edit (migration 0014). */
  occurredTime: string | null;
  /** The same on every record of one split bill (migration 0012). */
  splitId: string | null;
};

export type RecurringItem = {
  id: string;
  /**
   * "bill" is any recurring expense; "income" any recurring income besides
   * payday; "saving" a set amount into a savings wallet every payday (0032).
   */
  kind: "payday" | "bill" | "income" | "saving";
  name: string;
  amount: number | null;
  amountVaries: boolean;
  accountId: string | null;
  category: string | null;
  frequency: Frequency;
  day1: number;
  day2: number | null;
  endsOn: string | null;
  /** The day it was added (Philippine time): no bill is late from before then. */
  startsOn: string | null;
  /** Set on SSS, PhilHealth and Pag-IBIG bills the payroll calculator manages. */
  payrollKey: string | null;
  /** Weekly payday: the weeks of the month that pay (migration 0022). Null: every week. */
  weeks: number[] | null;
  /** Payday: each payday's own amount, by week or by day (migration 0022). Null: all the same. */
  amounts: (number | null)[] | null;
  /** Daily payday: the weekdays you're paid (migration 0023). Null: every day. */
  weekdays: number[] | null;
  /** A payday saving: the savings wallet it goes into (migration 0032). */
  toAccountId: string | null;
};

export type BillPayment = {
  recurringItemId: string;
  dueOn: string;
  transactionId: string;
};

/** A one-off planned cashflow: money out (expense) or in (income). */
export type PlannedExpense = {
  id: string;
  /** set_aside: money moved into savings for a wishlist plan (0031). */
  type: "expense" | "income" | "set_aside";
  name: string;
  amount: number;
  category: string;
  dueOn: string;
  accountId: string | null;
  transactionId: string | null;
  /** Set on income tax payments the payroll calculator manages ("2026-Q3"). */
  payrollKey: string | null;
  /** The wishlist plan it came from, when you made one real (0030). */
  wishId: string | null;
  /** A set-aside: the savings wallet it goes into (0031). */
  toAccountId: string | null;
};

export type Budget = { id: string; category: string; amount: number };

/** A BNPL purchase or a loan, paid down in installments (Phase 3). */
export type InstallmentPlan = {
  id: string;
  kind: "bnpl" | "loan";
  accountId: string;
  name: string;
  principal: number;
  feeTotal: number;
  months: number;
  payFromAccountId: string | null;
  /** The purchase behind it (a split bill: one of its records); null for a bill added by hand. */
  sourceTxnId: string | null;
  /**
   * Someone else's plan on your credit line: the person who pays it
   * (migration 0019). Never in your forecast or Safe to spend.
   */
  personId: string | null;
  /**
   * "salary": your office takes its payments from your pay (migration 0025),
   * so they come off a payday instead of out of a wallet.
   */
  payBy: "wallet" | "salary";
  payments: ScheduledPayment[];
};

export type ScheduledPayment = {
  id: string;
  planId: string;
  seq: number;
  dueOn: string;
  amount: number;
  principalPart: number;
  feePart: number;
  /** The transfer or fee transaction once paid; null while unpaid. */
  transactionId: string | null;
};

/** A recent expense, income or transfer to repeat with one tap in Add. */
export type Template = Omit<
  Transaction,
  "id" | "occurredOn" | "createdAt" | "occurredTime" | "splitId"
>;

/**
 * Supabase errors are plain objects; wrap them so error pages and logs show
 * the code and message. PGRST205 means a table is missing: a migration in
 * supabase/migrations hasn't been run yet.
 */
function dbError(error: { code?: string; message: string }) {
  return new Error(`Supabase ${error.code ?? "error"}: ${error.message}`, { cause: error });
}

// One client per request, shared by every read in it.
const db = cache(async () => {
  // Supabase checks token expiry with Date.now(); see lib/auth.ts.
  await connection();
  return createClient();
});

// Every account's balance, read once per request: wallets and people share it.
const readBalances = cache(async () => {
  const supabase = await db();
  return supabase.from("account_balances").select("account_id, balance");
});

/**
 * Wallets, credit lines and loans. People (utang and pautang) are accounts
 * too, but only come back with `includePeople`: see getPeople.
 */
export async function getAccounts({ includeArchived = false, includePeople = false } = {}): Promise<
  Account[]
> {
  // Home, Plan and the Add sheet over them each ask for accounts; read once
  // per request. cache() compares arguments by identity, so pass plain flags.
  return readAccounts(includeArchived, includePeople);
}

const readAccounts = cache(
  async (includeArchived: boolean, includePeople: boolean): Promise<Account[]> => {
    const supabase = await db();
    const select = (columns: string) => {
      let query = supabase.from("accounts").select(columns).order("created_at");
      if (!includeArchived) query = query.eq("archived", false);
      if (!includePeople) query = query.neq("type", "person");
      return query;
    };
    const base = "id, name, type, starting_balance, credit_limit, due_day, archived";

    const wallet = `${base}, purpose, interest_rate, interest_since`;
    const payout = `${wallet}, interest_payout`;
    const goals = `${payout}, goal_amount, goal_date`;

    const dollars = `${goals}, currency, fx_rate, matures_on`;

    const [first, balances] = await Promise.all([
      select(`${dollars}, cutoff_day, credit_kind`),
      readBalances(),
    ]);
    // 42703: migration 0026 (or 0019, 0017, 0016, 0011, 0010) hasn't been run
    // yet. Every credit line is then BNPL, credit lines have no cutoff day,
    // every wallet is in pesos, wallets have no goals, interest is credited
    // daily, and without 0010 every wallet is spending money.
    let accounts = first;
    for (const columns of [`${dollars}, cutoff_day`, dollars, goals, payout, wallet, base]) {
      if (accounts.error?.code !== "42703") break;
      accounts = await select(columns);
    }
    if (accounts.error) throw dbError(accounts.error);
    if (balances.error) throw dbError(balances.error);

    const balanceById = new Map(
      balances.data.map((b) => [b.account_id as string, Number(b.balance)]),
    );
    const rows = accounts.data as unknown as AccountRow[];
    // Dollar wallets count at today's rate; only looked up when you have one.
    const today = rows.some((a) => a.currency === "USD") ? await getUsdRate() : null;
    return rows.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type as AccountType,
      startingBalance: Number(a.starting_balance),
      balance: balanceById.get(a.id) ?? Number(a.starting_balance),
      creditLimit: a.credit_limit === null ? null : Number(a.credit_limit),
      dueDay: a.due_day,
      cutoffDay: a.cutoff_day ?? null,
      ...(a.credit_kind === "card" ? { creditKind: "card" as const } : {}),
      archived: a.archived,
      purpose: isWalletPurpose(a.purpose) ? a.purpose : "spending",
      interestRate: a.interest_rate == null ? null : Number(a.interest_rate),
      interestSince: a.interest_since ?? null,
      interestPayout: isInterestPayout(a.interest_payout) ? a.interest_payout : "daily",
      goalAmount: a.goal_amount == null ? null : Number(a.goal_amount),
      goalDate: a.goal_date ?? null,
      currency: isCurrency(a.currency) ? a.currency : "PHP",
      ...dollarRates(a, today),
      maturesOn: a.matures_on ?? null,
    }));
  },
);

/** A USD wallet's rates: worth now (today's, else yours) and what you got. */
function dollarRates(a: AccountRow, today: UsdRate | null) {
  const boughtAt = a.currency === "USD" && a.fx_rate != null ? Number(a.fx_rate) : null;
  if (boughtAt === null) return { fxRate: null, boughtAt: null, fxAsOf: null };
  return today
    ? { fxRate: today.rate, boughtAt, fxAsOf: today.asOf }
    : { fxRate: boughtAt, boughtAt, fxAsOf: null };
}

type AccountRow = {
  id: string;
  credit_kind?: string | null;
  name: string;
  type: string;
  starting_balance: number | string;
  credit_limit: number | string | null;
  due_day: number | null;
  cutoff_day?: number | null;
  archived: boolean;
  purpose?: string;
  interest_rate?: number | string | null;
  interest_since?: string | null;
  interest_payout?: string;
  goal_amount?: number | string | null;
  goal_date?: string | null;
  currency?: string;
  fx_rate?: number | string | null;
  matures_on?: string | null;
};

/** The last day interest was logged on each wallet, by account id. */
export async function getLastInterest(): Promise<Map<string, string>> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("transactions")
    .select("account_id, occurred_on")
    .eq("type", "income")
    .eq("category", "interest")
    .order("occurred_on", { ascending: false })
    .limit(500);
  if (error) throw dbError(error);
  const last = new Map<string, string>();
  for (const row of data) if (!last.has(row.account_id)) last.set(row.account_id, row.occurred_on);
  return last;
}

type RecurringRow = {
  id: string;
  kind: RecurringItem["kind"];
  name: string;
  amount: number | string | null;
  amount_varies: boolean;
  account_id: string | null;
  category: string | null;
  frequency: Frequency;
  day1: number;
  day2: number | null;
  ends_on: string | null;
  created_at?: string | null;
  /** Missing until migration 0013. */
  payroll_key?: string | null;
  /** Missing until migration 0022. */
  pay_weeks?: number[] | null;
  pay_amounts?: (number | string | null)[] | null;
  /** Missing until migration 0023. */
  pay_weekdays?: number[] | null;
  /** Missing until migration 0032. */
  to_account_id?: string | null;
};

export async function getRecurringItems(): Promise<RecurringItem[]> {
  const supabase = await db();
  // "*": columns from later migrations are there once they're run.
  const { data, error } = await supabase.from("recurring_items").select("*").order("created_at");
  if (error) throw dbError(error);
  return (data as unknown as RecurringRow[]).map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    amount: r.amount === null ? null : Number(r.amount),
    amountVaries: r.amount_varies,
    accountId: r.account_id,
    category: r.category,
    frequency: r.frequency,
    day1: r.day1,
    day2: r.day2,
    endsOn: r.ends_on,
    startsOn: r.created_at ? getToday(new Date(r.created_at)) : null,
    payrollKey: r.payroll_key ?? null,
    weeks: r.pay_weeks?.length ? r.pay_weeks.map(Number) : null,
    amounts: r.pay_amounts?.length
      ? r.pay_amounts.map((a) => (a === null ? null : Number(a)))
      : null,
    weekdays: r.pay_weekdays?.length ? r.pay_weekdays.map(Number) : null,
    toAccountId: r.to_account_id ?? null,
  }));
}

/**
 * Payday savings go into a wallet you still use: an archived one's is left
 * out until you restore it (getAccounts leaves archived wallets out).
 */
function activeSavings(recurring: RecurringItem[], accounts: { id: string }[]) {
  return recurring.filter(
    (r) => r.kind !== "saving" || accounts.some((a) => a.id === r.toAccountId),
  );
}

/** Bill payments for scheduled dates on or after `from`. */
export async function getBillPayments(from: string): Promise<BillPayment[]> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("bill_payments")
    .select("recurring_item_id, due_on, transaction_id")
    .gte("due_on", from);
  if (error) throw dbError(error);
  return data.map((p) => ({
    recurringItemId: p.recurring_item_id,
    dueOn: p.due_on,
    transactionId: p.transaction_id,
  }));
}

/** A payday one of your payday savings is skipped on (migration 0036). */
export type SavingSkip = { recurringItemId: string; dueOn: string };

/** Skipped payday savings on or after `from`. "missing" until migration 0036 is run. */
export async function getSavingSkips(from: string): Promise<SavingSkip[] | "missing"> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("saving_skips")
    .select("recurring_item_id, due_on")
    .gte("due_on", from)
    .order("due_on");
  if (error?.code === "42P01" || error?.code === "PGRST205") return "missing";
  if (error) throw dbError(error);
  return data.map((s) => ({ recurringItemId: s.recurring_item_id, dueOn: s.due_on }));
}

/**
 * Which of these transactions paid a bill, a planned item or an installment.
 * Those were already counted in Safe to spend as "due before payday", so
 * they aren't counted again as spending.
 */
export async function getScheduledTransactionIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const supabase = await db();
  const list = ids.join(",");
  const [bills, planned, payments] = await Promise.all([
    supabase.from("bill_payments").select("transaction_id").in("transaction_id", ids),
    supabase.from("planned_expenses").select("transaction_id").in("transaction_id", ids),
    supabase
      .from("scheduled_payments")
      .select("transfer_txn_id, fee_txn_id")
      .or(`transfer_txn_id.in.(${list}),fee_txn_id.in.(${list})`),
  ]);
  if (bills.error) throw dbError(bills.error);
  if (planned.error) throw dbError(planned.error);
  if (payments.error) throw dbError(payments.error);
  return new Set(
    [
      ...bills.data.map((r) => r.transaction_id),
      ...planned.data.map((r) => r.transaction_id),
      ...payments.data.flatMap((r) => [r.transfer_txn_id, r.fee_txn_id]),
    ].filter((id): id is string => Boolean(id)),
  );
}

/** Planned items due on or after `from`, plus any still unlogged from before. */
export async function getPlannedExpenses(from: string): Promise<PlannedExpense[]> {
  const supabase = await db();
  const base = "id, type, name, amount, category, due_on, account_id, transaction_id";
  const select = (columns: string) =>
    supabase
      .from("planned_expenses")
      .select(columns)
      .or(`due_on.gte.${from},transaction_id.is.null`)
      .order("due_on");
  // 42703: a migration hasn't been run yet: 0031 (to_account_id), 0030 (wish_id),
  // or 0013 (payroll_key) too.
  let result = await select(`${base}, payroll_key, wish_id, to_account_id`);
  if (result.error?.code === "42703") result = await select(`${base}, payroll_key, wish_id`);
  if (result.error?.code === "42703") result = await select(`${base}, payroll_key`);
  if (result.error?.code === "42703") result = await select(base);
  const { data, error } = result;
  if (error) throw dbError(error);
  return (data as unknown as PlannedRow[]).map((p) => ({
    id: p.id,
    type: p.type,
    name: p.name,
    amount: Number(p.amount),
    category: p.category,
    dueOn: p.due_on,
    accountId: p.account_id,
    transactionId: p.transaction_id,
    payrollKey: p.payroll_key ?? null,
    wishId: p.wish_id ?? null,
    toAccountId: p.to_account_id ?? null,
  }));
}

type PlannedRow = {
  id: string;
  type: PlannedExpense["type"];
  name: string;
  amount: number | string;
  category: string;
  due_on: string;
  account_id: string | null;
  transaction_id: string | null;
  payroll_key?: string | null;
  wish_id?: string | null;
  to_account_id?: string | null;
};

/**
 * The payroll calculator's settings, saved days and overtime from Jan 1 last
 * year (enough for this year's tax). Null when it isn't set up; "missing"
 * while migration 0013 hasn't been run.
 */
export async function getPayroll(today: string): Promise<PayrollRecords | null | "missing"> {
  return readPayrollOnce(today);
}

// Plan reads it for the paydays and for office days; once per request.
const readPayrollOnce = cache(async (today: string) => readPayroll(await db(), today));

/** getPayroll with a client you already have, e.g. in a Server Action. */
export async function readPayroll(
  supabase: Awaited<ReturnType<typeof createClient>>,
  today: string,
): Promise<PayrollRecords | null | "missing"> {
  const from = `${Number(today.slice(0, 4)) - 1}-01-01`;
  const [s, d, o, c, p, cc, dd, m] = await Promise.all([
    supabase.from("payroll_settings").select("*").maybeSingle(),
    supabase
      .from("payroll_days")
      // "*": paid is there once migration 0035 is run.
      .select("*")
      .gte("work_date", from)
      .order("work_date"),
    supabase
      .from("payroll_overtime")
      .select("work_date, starts_at, ends_at")
      .gte("work_date", from)
      .order("work_date")
      .order("starts_at"),
    // "*": monthly_pay is there once migration 0023 is run.
    supabase.from("payroll_pay_changes").select("*").order("starts_on"),
    // Your cutoffs follow how often you're paid.
    supabase.from("recurring_items").select("frequency").eq("kind", "payday").maybeSingle(),
    supabase
      .from("payroll_cutoff_changes")
      .select("usual_start, starts_on, ends_on, paid_on")
      .order("usual_start"),
    // PGRST205 until migration 0024 is run: your office takes nothing.
    supabase.from("payroll_deductions").select("id, name, amount, kind, taken").order("created_at"),
    // PGRST205 until migration 0035 is run: no months to check.
    supabase.from("payroll_months").select("month, amounts").gte("month", from),
  ]);
  // 42703 until migration 0025 is run: every deduction is a monthly amount you typed.
  const deductionRows =
    dd.error?.code === "42703"
      ? await supabase.from("payroll_deductions").select("id, name, amount").order("created_at")
      : dd;
  if (s.error?.code === "PGRST205") return "missing";
  if (s.error) throw dbError(s.error);
  if (d.error) throw dbError(d.error);
  if (o.error) throw dbError(o.error);
  // PGRST205 until migration 0021 is run: one rate for every cutoff.
  if (c.error && c.error.code !== "PGRST205") throw dbError(c.error);
  if (deductionRows.error && deductionRows.error.code !== "PGRST205")
    throw dbError(deductionRows.error);
  if (m.error && m.error.code !== "PGRST205") throw dbError(m.error);
  if (!s.data) return null;
  const row = s.data;
  const settings: PayrollRecords["settings"] = {
    dailyRate: Number(row.daily_rate),
    hoursPerDay: Number(row.hours_per_day),
    startTime: String(row.start_time).slice(0, 5),
    overtimeRate: Number(row.overtime_rate),
    monthlyBase: row.monthly_base === null ? null : Number(row.monthly_base),
    startedOn: row.started_on,
    paySss: row.pay_sss,
    payPhilhealth: row.pay_philhealth,
    payPagibig: row.pay_pagibig,
    payTax: row.pay_tax,
    // Undefined until migration 0018 is run.
    sssAmount: row.sss_amount == null ? null : Number(row.sss_amount),
    philhealthAmount: row.philhealth_amount == null ? null : Number(row.philhealth_amount),
    pagibigAmount: row.pagibig_amount == null ? null : Number(row.pagibig_amount),
    // Undefined until migration 0021 is run: the 1st and 16th.
    ...(row.cutoff_day1 != null && row.cutoff_day2 != null
      ? { cutoffDays: [Number(row.cutoff_day1), Number(row.cutoff_day2)] as const }
      : {}),
    // Undefined until migration 0022 is run: Monday, and the 1st.
    ...(row.cutoff_weekday != null ? { cutoffWeekday: Number(row.cutoff_weekday) } : {}),
    ...(row.cutoff_month_day != null ? { cutoffMonthDay: Number(row.cutoff_month_day) } : {}),
    ...(p.data?.frequency ? { frequency: p.data.frequency as Frequency } : {}),
    // Undefined until migration 0023 is run: pay per day, weekends off, no moved cutoffs.
    ...(row.monthly_pay != null ? { monthlyPay: Number(row.monthly_pay) } : {}),
    ...(row.saturday ? { saturday: row.saturday } : {}),
    ...(row.sunday ? { sunday: row.sunday } : {}),
    ...(cc.data?.length
      ? {
          cutoffChanges: cc.data.map((ch) => ({
            usual: ch.usual_start,
            start: ch.starts_on,
            end: ch.ends_on,
            paidOn: ch.paid_on,
          })),
        }
      : {}),
    // Missing until migration 0025 is run: self-employed, as before.
    ...(isEmployment(row.employment) ? { employment: row.employment } : {}),
    // Undefined until migration 0035 is run: no allowance, pay Pong can work out.
    ...(Number(row.allowance) > 0 ? { allowance: Number(row.allowance) } : {}),
    ...(row.varies ? { varies: true } : {}),
  };
  const saved: SavedDeduction[] = ((deductionRows.data ?? []) as DeductionRow[]).map((x) => ({
    id: x.id,
    name: x.name,
    amount: x.amount == null ? null : Number(x.amount),
    ...(x.kind ? { kind: x.kind } : {}),
    ...(x.taken ? { taken: x.taken } : {}),
  }));
  return {
    settings,
    days: d.data.map((day) => ({
      date: day.work_date,
      status: day.status,
      leaveType: day.leave_type,
      note: day.note,
      timeIn: day.time_in ? String(day.time_in).slice(0, 5) : null,
      ...(day.paid ? { paid: true } : {}),
    })),
    overtime: o.data.map((ot) => ({
      date: ot.work_date,
      start: String(ot.starts_at).slice(0, 5),
      end: String(ot.ends_at).slice(0, 5),
    })),
    changes: (c.data ?? []).map((ch) => ({
      from: ch.starts_on,
      dailyRate: Number(ch.daily_rate),
      hoursPerDay: Number(ch.hours_per_day),
      startTime: String(ch.start_time).slice(0, 5),
      overtimeRate: Number(ch.overtime_rate),
      monthlyPay: ch.monthly_pay == null ? null : Number(ch.monthly_pay),
    })),
    deductions: resolveDeductions(settings, saved),
    ...(m.data
      ? {
          months: Object.fromEntries(
            m.data.map((x) => [
              String(x.month).slice(0, 7),
              (x.amounts as (number | string)[] | null)?.map(Number) ?? null,
            ]),
          ),
        }
      : {}),
  };
}

type DeductionRow = {
  id: string;
  name: string;
  amount: number | string | null;
  kind?: DeductionKind;
  taken?: DeductionTaken;
};

/**
 * Each payday's own amount when the payroll calculator is set up: the pay
 * for the cutoffs it pays, weekly, monthly or twice a month.
 */
async function payrollAmounts(
  recurring: RecurringItem[],
  today: string,
  until: string,
  salaryLoans: SalaryLoan[] = [],
  from: string = today,
) {
  const payday = recurring.find((r) => r.kind === "payday");
  if (!payday) return undefined;
  const payroll = await getPayroll(today);
  // Pay that changes each time is a guess on the payday itself: your last pay.
  if (!payroll || payroll === "missing" || payroll.settings.varies) return undefined;
  return paydayAmounts({ ...payroll, salaryLoans }, payday, from, until, today);
}

/** A payday that came in: what landed, after any salary loans paid from it. */
export type PaydayReceipt = {
  transactionId: string;
  amount: number;
  accountId: string;
  /** The day it was added. */
  occurredOn: string;
};

/** Paydays you've added, by the date they were due, from `from` up to but not including `until`. */
export async function getPaydayReceipts(
  paydayId: string,
  from: string,
  until: string,
): Promise<Record<string, PaydayReceipt>> {
  const supabase = await db();
  const { data: logged, error } = await supabase
    .from("bill_payments")
    .select("due_on, transaction_id")
    .eq("recurring_item_id", paydayId)
    .gte("due_on", from)
    .lt("due_on", until);
  if (error) throw dbError(error);
  if (!logged.length) return {};
  const { data: txns, error: txnError } = await supabase
    .from("transactions")
    .select("id, amount, account_id, occurred_on")
    .in(
      "id",
      logged.map((l) => l.transaction_id),
    );
  if (txnError) throw dbError(txnError);
  // Salary loans paid from it: transfers out of the same wallet that day (undoPayday finds them the same way).
  const { data: loans, error: loanError } = await supabase
    .from("transactions")
    .select("amount, account_id, occurred_on")
    .like("note", `%${FROM_PAY}`)
    .in(
      "occurred_on",
      txns.map((t) => t.occurred_on),
    );
  if (loanError) throw dbError(loanError);
  return Object.fromEntries(
    logged.flatMap((l) => {
      const t = txns.find((x) => x.id === l.transaction_id);
      if (!t) return [];
      const paid = loans
        .filter((x) => x.account_id === t.account_id && x.occurred_on === t.occurred_on)
        .reduce((sum, x) => sum + Number(x.amount), 0);
      return [
        [
          l.due_on as string,
          {
            transactionId: t.id as string,
            amount: roundCents(Number(t.amount) - paid),
            accountId: t.account_id as string,
            occurredOn: t.occurred_on as string,
          },
        ],
      ];
    }),
  );
}

/** How many days after a payday Home keeps asking if it came in. */
const PAY_ASK_DAYS = 6;

/** The latest payday, not added yet, and which one of the month it is ("Week 1"). */
export type PayPrompt = { item: ForecastItem; label: string };

/** One payday of a month whose amounts you can change. */
export type MonthPayday = {
  date: string;
  label: string;
  amount: number;
  /** Already came in: it stays as it is. */
  received?: boolean;
};

/**
 * The payday Home asks about: "Did your pay come in?" It stays asked for a
 * few days after it's due, but not from the day you set it up (what you had
 * is in your balances) or before, and not once you added your salary another
 * way. Null: nothing to ask.
 */
export async function getPayPrompt(today: string): Promise<PayPrompt | null> {
  const [recurring, mode] = await Promise.all([getRecurringItems(), getStudentMode()]);
  const payday = recurring.find((r) => r.kind === "payday");
  if (!payday || mode.student) return null;
  const from = addDays(today, -PAY_ASK_DAYS);
  // Past today, in case a payday was moved up to today from its usual date.
  const until = addDays(today, 45);
  const [plans, billPayments] = await Promise.all([getInstallmentPlans(), getBillPayments(from)]);
  const paydayAmounts = await payrollAmounts(recurring, today, until, salaryLoansOf(plans), from);
  const last = scheduledItems(
    { recurring: [payday], billPayments, planned: [], paydayAmounts },
    from,
    until,
  )
    .filter((i) => i.dueOn <= today && (!payday.startsOn || i.dueOn > payday.startsOn))
    .at(-1);
  if (!last || last.transactionId) return null;
  // Added your salary another way since then: nothing to ask.
  const supabase = await db();
  const { data: salary, error } = await supabase
    .from("transactions")
    .select("id")
    .eq("type", "income")
    .eq("category", "salary")
    .gte("occurred_on", last.dueOn)
    .limit(1);
  if (error) throw dbError(error);
  if (salary.length) return null;
  return { item: last, label: paydayLabel(last.scheduledOn ?? last.dueOn, payday) };
}

/** One payday on Estimated Pay. */
export type PaydayRow = {
  /** Its usual date, and the day it's paid when that moved. */
  date: string;
  dueOn: string;
  label: string;
  /** Null: no pay that week, as you typed it. */
  item: ForecastItem | null;
  amount: number | null;
  receipt: PaydayReceipt | null;
  /** "PERA" when it comes with this payday. */
  allowance: string | null;
  /** You can add it now: it's due, or it's the next one. */
  canAdd: boolean;
};

/** The paydays from `from` up to but not including `until`: what came in, and Pong's estimate for the rest. */
export async function getPaydayRows(
  recurring: RecurringItem[],
  from: string,
  until: string,
  today: string,
): Promise<PaydayRow[]> {
  const payday = recurring.find((r) => r.kind === "payday");
  if (!payday) return [];
  const [plans, billPayments, receipts] = await Promise.all([
    getInstallmentPlans(),
    getBillPayments(from),
    getPaydayReceipts(payday.id, from, until),
  ]);
  const amounts = await payrollAmounts(recurring, today, until, salaryLoansOf(plans), from);
  const items = scheduledItems(
    { recurring: [payday], billPayments, planned: [], paydayAmounts: amounts },
    from,
    until,
  );
  // The next one still to come can be added early, if it's the very next payday.
  const next = nextOccurrence(payday, addDays(today, -1));
  return occurrences(payday, from, until).map((date) => {
    const item = items.find((i) => (i.scheduledOn ?? i.dueOn) === date) ?? null;
    const receipt = receipts[date] ?? null;
    const dueOn = item?.dueOn ?? date;
    return {
      date,
      dueOn,
      label: paydayLabel(date, payday),
      item,
      amount: receipt?.amount ?? item?.amount ?? null,
      receipt,
      allowance: amounts?.[date]?.allowance?.name ?? null,
      canAdd:
        !receipt &&
        item !== null &&
        (!payday.startsOn || dueOn >= payday.startsOn) &&
        (dueOn <= today || date === next),
    };
  });
}

/**
 * The categories you added (Settings › Categories), oldest first, hidden ones
 * too so old entries still show theirs. Once per request. None before
 * migration 0027.
 */
export const getUserCategories = cache(async (): Promise<UserCategory[]> => {
  const supabase = await db();
  return readUserCategories(supabase);
});

/** getUserCategories with a client you already have, e.g. in a Server Action. */
export async function readUserCategories(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<UserCategory[]> {
  const { data, error } = await supabase
    .from("user_categories")
    .select("id, type, key, label, icon, tint, hidden")
    .order("created_at");
  // 42P01 / PGRST205: the table isn't there until migration 0027 is run.
  if (error?.code === "42P01" || error?.code === "PGRST205") return [];
  if (error) throw dbError(error);
  return data.map((c) => ({
    id: c.id as string,
    type: c.type === "income" ? "income" : "expense",
    key: c.key as string,
    label: c.label as string,
    icon: c.icon as string,
    tint: c.tint as string,
    hidden: Boolean(c.hidden),
  }));
}

/** A plan in Plan › Wishlist: Pong picks when and how. 'scheduled' once you made it real. */
export type WishItem = Wish & { status: "idea" | "scheduled" };

/** Your wishlist, oldest first. "missing" until migration 0029 is run. */
export async function getWishlist(): Promise<WishItem[] | "missing"> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("wishlist_items")
    .select("id, name, amount, category, earliest, by_date, fee_rate, status")
    .order("created_at");
  if (error?.code === "42P01" || error?.code === "PGRST205") return "missing";
  if (error) throw dbError(error);
  return data.map((w) => ({
    id: w.id as string,
    name: w.name as string,
    amount: Number(w.amount),
    category: w.category as string,
    earliest: w.earliest as string,
    by: (w.by_date as string | null) ?? null,
    feeRate: Number(w.fee_rate),
    status: w.status === "scheduled" ? "scheduled" : "idea",
  }));
}

export async function getBudgets(): Promise<Budget[]> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("budgets")
    .select("id, category, amount")
    .order("created_at");
  if (error) throw dbError(error);
  return data.map((b) => ({ id: b.id, category: b.category, amount: Number(b.amount) }));
}

/**
 * The budget period `date` is in: payday to payday, or the calendar kinsenas
 * without a payday (see budget-plan.ts). Student mode has no payday (it stays
 * saved, hidden), so it's the kinsenas.
 */
export async function getBudgetPeriod(date: string): Promise<BudgetPeriod> {
  const [recurring, mode] = await Promise.all([getRecurringItems(), getStudentMode()]);
  const payday = mode.student ? null : (recurring.find((r) => r.kind === "payday") ?? null);
  return budgetPeriod(date, payday);
}

/**
 * Your spending goals (Insights), the soonest to end first. "missing" until
 * migration 0028 is run, so Insights can say goals need it.
 */
export async function getGoals(): Promise<Goal[] | "missing"> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("spending_goals")
    .select("id, category, subcategory, limit_amount, starts_on, ends_on")
    .order("ends_on")
    .order("created_at");
  if (error?.code === "42P01" || error?.code === "PGRST205") return "missing";
  if (error) throw dbError(error);
  return data.map((g) => ({
    id: g.id as string,
    category: g.category as string,
    subcategory: (g.subcategory as string | null) ?? null,
    limit: Number(g.limit_amount),
    startsOn: g.starts_on as string,
    endsOn: g.ends_on as string,
  }));
}

/**
 * Installment plans with their payments, oldest first. `accountId` limits
 * it to one credit line or loan.
 */
export async function getInstallmentPlans(accountId?: string): Promise<InstallmentPlan[]> {
  const supabase = await db();
  const columns =
    "id, kind, account_id, name, principal, fee_total, months, pay_from_account_id, source_txn_id";
  const select = (cols: string) => {
    const query = supabase.from("installment_plans").select(cols).order("created_at");
    return accountId ? query.eq("account_id", accountId) : query;
  };
  const [first, s] = await Promise.all([
    select(`${columns}, person_id, pay_by`),
    supabase
      .from("scheduled_payments")
      .select(
        "id, plan_id, seq, due_on, amount, principal_part, fee_part, transfer_txn_id, fee_txn_id",
      )
      .order("due_on"),
  ]);
  // 42703: migration 0025 (pay_by) or 0019 (person_id) hasn't been run yet:
  // every plan is paid from a wallet, and yours.
  let p = first;
  if (p.error?.code === "42703") p = await select(`${columns}, person_id`);
  if (p.error?.code === "42703") p = await select(columns);
  if (p.error) throw dbError(p.error);
  if (s.error) throw dbError(s.error);

  return (p.data as unknown as PlanRow[]).map((plan) => ({
    id: plan.id,
    kind: plan.kind,
    accountId: plan.account_id,
    name: plan.name,
    principal: Number(plan.principal),
    feeTotal: Number(plan.fee_total),
    months: plan.months,
    payFromAccountId: plan.pay_from_account_id,
    sourceTxnId: plan.source_txn_id,
    personId: plan.person_id ?? null,
    payBy: plan.pay_by === "salary" ? "salary" : "wallet",
    payments: s.data
      .filter((row) => row.plan_id === plan.id)
      .map((row) => ({
        id: row.id,
        planId: row.plan_id,
        seq: row.seq,
        dueOn: row.due_on,
        amount: Number(row.amount),
        principalPart: Number(row.principal_part),
        feePart: Number(row.fee_part),
        transactionId: row.transfer_txn_id ?? row.fee_txn_id,
      })),
  }));
}

type PlanRow = {
  id: string;
  kind: InstallmentPlan["kind"];
  account_id: string;
  name: string;
  principal: number | string;
  fee_total: number | string;
  months: number;
  pay_from_account_id: string | null;
  source_txn_id: string | null;
  person_id?: string | null;
  pay_by?: string | null;
};

/**
 * Drops the activity of archived wallets, credit lines and loans: anything
 * moving money in or out of one, and the fees paid on its installments
 * (those sit on the wallet that paid them). Archived people keep theirs.
 * Balances and the account's own page still count all of it.
 */
export async function withoutArchived(transactions: Transaction[]): Promise<Transaction[]> {
  if (!transactions.length) return transactions;
  const supabase = await db();
  const { data: archived, error } = await supabase
    .from("accounts")
    .select("id")
    .eq("archived", true)
    .neq("type", "person");
  if (error) throw dbError(error);
  if (!archived.length) return transactions;
  const accountIds = new Set(archived.map((a) => a.id as string));

  const { data: plans, error: planError } = await supabase
    .from("installment_plans")
    .select("id")
    .in("account_id", [...accountIds]);
  if (planError) throw dbError(planError);
  const hidden = new Set<string>();
  if (plans.length) {
    const { data: payments, error: paymentError } = await supabase
      .from("scheduled_payments")
      .select("transfer_txn_id, fee_txn_id")
      .in(
        "plan_id",
        plans.map((p) => p.id as string),
      );
    if (paymentError) throw dbError(paymentError);
    for (const p of payments) {
      if (p.transfer_txn_id) hidden.add(p.transfer_txn_id);
      if (p.fee_txn_id) hidden.add(p.fee_txn_id);
    }
  }
  return transactions.filter(
    (t) =>
      !hidden.has(t.id) &&
      !accountIds.has(t.accountId) &&
      !(t.toAccountId && accountIds.has(t.toAccountId)),
  );
}

/** Installments as forecast inputs: "Running shoes (2 of 3)". */
export function installmentInputs(
  plans: InstallmentPlan[],
): NonNullable<ScheduleInputs["installments"]> {
  return plans.flatMap((plan) =>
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
  );
}

/** Everyone with utang or pautang, with their entries. */
export async function getPeople({ includeArchived = false } = {}): Promise<Person[]> {
  return readPeople(includeArchived);
}

// Once per request, like readAccounts.
const readPeople = cache(async (includeArchived: boolean): Promise<Person[]> => {
  const supabase = await db();
  let accounts = supabase
    .from("accounts")
    .select("id, name, contact, starting_balance, archived")
    .eq("type", "person")
    .order("name");
  if (!includeArchived) accounts = accounts.eq("archived", false);
  const [a, b, e] = await Promise.all([
    accounts,
    readBalances(),
    supabase
      .from("person_entries")
      .select("transaction_id, person_id, kind, due_on, count_in_forecast, split_total")
      .order("created_at"),
  ]);
  if (a.error) throw dbError(a.error);
  if (b.error) throw dbError(b.error);
  if (e.error) throw dbError(e.error);

  const balanceById = new Map(b.data.map((row) => [row.account_id as string, Number(row.balance)]));
  return a.data.map((p) => ({
    id: p.id,
    name: p.name,
    contact: p.contact,
    balance: balanceById.get(p.id) ?? Number(p.starting_balance),
    entries: e.data
      .filter((row) => row.person_id === p.id)
      .map((row) => ({
        transactionId: row.transaction_id,
        personId: row.person_id,
        kind: row.kind as EntryKind,
        dueOn: row.due_on,
        countInForecast: row.count_in_forecast,
        splitTotal: row.split_total === null ? null : Number(row.split_total),
      })),
  }));
});

/**
 * Everyone you can pick on Add: name and balance only, without the entries
 * getPeople reads (those grow with every utang and pautang).
 */
export async function getPeopleToPick(): Promise<{ id: string; name: string; balance: number }[]> {
  const supabase = await db();
  const [a, b] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, starting_balance")
      .eq("type", "person")
      .eq("archived", false)
      .order("name"),
    readBalances(),
  ]);
  if (a.error) throw dbError(a.error);
  if (b.error) throw dbError(b.error);
  const balanceById = new Map(b.data.map((row) => [row.account_id as string, Number(row.balance)]));
  return a.data.map((p) => ({
    id: p.id,
    name: p.name,
    balance: balanceById.get(p.id) ?? Number(p.starting_balance),
  }));
}

/**
 * When the home screen widget key was made, or null when there's none.
 * `missing` means migration 0009 hasn't been run yet.
 */
export async function getWidgetKey(): Promise<{ createdAt: string } | null | "missing"> {
  const supabase = await db();
  const { data, error } = await supabase.from("widget_keys").select("created_at").maybeSingle();
  if (error?.code === "PGRST205") return "missing";
  if (error) throw dbError(error);
  return data ? { createdAt: data.created_at } : null;
}

export type PushPhone = { id: string; endpoint: string; label: string | null; createdAt: string };
export type PushSetup = {
  phones: PushPhone[];
  prefs: { bills: boolean; payday: boolean; people: boolean };
};

/** Settings › Notifications: your phones and which kinds you want. "missing" before step 33. */
export async function getPushSetup(): Promise<PushSetup | "missing"> {
  const supabase = await db();
  const [phones, prefs] = await Promise.all([
    supabase
      .from("push_subscriptions")
      .select("id, endpoint, label, created_at")
      .order("created_at", { ascending: false }),
    supabase.from("notify_settings").select("bills, payday, people").maybeSingle(),
  ]);
  if (phones.error?.code === "PGRST205" || prefs.error?.code === "PGRST205") return "missing";
  if (phones.error) throw dbError(phones.error);
  if (prefs.error) throw dbError(prefs.error);
  return {
    phones: (phones.data ?? []).map((p) => ({
      id: p.id,
      endpoint: p.endpoint,
      label: p.label,
      createdAt: p.created_at,
    })),
    prefs: prefs.data ?? { bills: true, payday: true, people: true },
  };
}

/**
 * Grocery mode: price memory (barcode → name and latest price per store),
 * the stores you've shopped at, most recent first.
 */
export async function getPriceMemory(): Promise<{ memory: PriceMemory; stores: string[] }> {
  const supabase = await db();
  const [products, prices, trips] = await Promise.all([
    supabase.from("products").select("id, barcode, name").limit(2000),
    supabase
      .from("product_prices")
      .select("product_id, store, price")
      .order("seen_at", { ascending: false })
      .limit(5000),
    supabase
      .from("grocery_trips")
      .select("store")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  if (products.error) throw dbError(products.error);
  if (prices.error) throw dbError(prices.error);
  if (trips.error) throw dbError(trips.error);

  const memory: PriceMemory = {};
  const byId = new Map(products.data.map((p) => [p.id, p]));
  // Newest first, so the first price seen per store is the latest.
  for (const row of prices.data) {
    const product = byId.get(row.product_id);
    if (!product) continue;
    const entry = (memory[product.barcode] ??= {
      name: product.name,
      prices: {},
      last: Number(row.price),
    });
    entry.prices[row.store] ??= Number(row.price);
  }
  return { memory, stores: [...new Set(trips.data.map((t) => t.store as string))] };
}

/**
 * Your grocery list (Grocery › List), oldest first, each with its product's
 * barcode. "missing" until migration 0034 is run.
 */
export async function getGroceryList(): Promise<ListItem[] | "missing"> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("grocery_list_items")
    .select("id, name, qty, price, must_have, ticked, product_id, products(barcode)")
    .order("created_at");
  if (error?.code === "42P01" || error?.code === "PGRST205") return "missing";
  if (error) throw dbError(error);
  return data.map((r) => {
    const product = r.products as { barcode: string } | { barcode: string }[] | null;
    const barcode = Array.isArray(product) ? product[0]?.barcode : product?.barcode;
    return {
      id: r.id as string,
      name: r.name as string,
      qty: Number(r.qty),
      price: r.price === null ? null : Number(r.price),
      mustHave: Boolean(r.must_have),
      ticked: Boolean(r.ticked),
      productId: (r.product_id as string | null) ?? null,
      barcode: barcode ?? null,
    };
  });
}

/** Items from your past grocery trips: what "Add usual buys" counts. */
export async function getRecentBuys(): Promise<
  { productId: string | null; barcode: string | null; name: string }[]
> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("grocery_items")
    .select("product_id, name, products(barcode)")
    .limit(1000);
  if (error) throw dbError(error);
  return data.map((r) => {
    const product = r.products as { barcode: string } | { barcode: string }[] | null;
    const barcode = Array.isArray(product) ? product[0]?.barcode : product?.barcode;
    return {
      productId: (r.product_id as string | null) ?? null,
      barcode: barcode ?? null,
      name: r.name as string,
    };
  });
}

export type PlanInputs = {
  accounts: Account[];
  /** Spending money in cash, bank and e-wallets right now. */
  inWallets: number;
  /** Savings, emergency fund and investments: yours, but not counted. */
  setAside: number;
  /** Null in student mode: an allowance instead. */
  payday: RecurringItem | null;
  /** Everyone with utang or pautang. */
  people: Person[];
  /** Paydays, recurring and planned items, installments and utang from today for `days` days. */
  items: ForecastItem[];
  /** Student mode (src/lib/student.ts). */
  student: boolean;
  /** Student mode: the next allowance, while it's still ahead. */
  nextAllowance: string | null;
  /** …or today: its phone reminder. */
  allowanceReminder: string | null;
  /** How the payment plan is worked out: pass to planToday and affordVerdict. */
  rules: PlanRules;
  /** Payday savings skipped lately or ahead; "missing" until migration 0036 is run. */
  savingSkips: SavingSkip[] | "missing";
};

/**
 * Pong's BNPL cap for this month, from your last few full months of income
 * and spending, and everything charged to your credit lines this month:
 * purchases on them and money moved out of them. Paying a line back doesn't
 * free up the month's cap.
 */
export async function getBnplCap(
  today: string,
  { accounts, inWallets, items }: Pick<PlanInputs, "accounts" | "inWallets" | "items">,
): Promise<BnplCap> {
  const [year, month] = today.split("-").map(Number);
  const from = dateInMonth(
    month > HISTORY_MONTHS ? year : year - 1,
    ((month - HISTORY_MONTHS + 11) % 12) + 1,
    1,
  );
  const thisMonth = monthContaining(today).start;
  const supabase = await db();
  const rows: {
    id: string;
    account_id: string;
    to_account_id: string | null;
    type: string;
    amount: number | string;
    occurred_on: string;
  }[] = [];
  // A few months of transactions can be more than one page.
  for (let page = 0; ; page += 1) {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, account_id, to_account_id, type, amount, occurred_on")
      .gte("occurred_on", from)
      .lte("occurred_on", today)
      .order("id")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw dbError(error);
    rows.push(...data);
    if (data.length < 1000) break;
  }

  const byId = new Map(accounts.map((a) => [a.id, a]));
  const credit = new Set(accounts.filter((a) => a.type === "credit_line").map((a) => a.id));
  // Dollar wallets' interest counts in pesos.
  const pesos = (t: (typeof rows)[number]) => {
    const account = byId.get(t.account_id);
    return account?.currency === "USD"
      ? Number(t.amount) * (account.fxRate ?? 0)
      : Number(t.amount);
  };
  const past = rows.filter((t) => t.occurred_on < thisMonth);
  const current = rows.filter((t) => t.occurred_on >= thisMonth);
  let history: MoneyHistory = {
    income: roundCents(
      past.filter((t) => t.type === "income").reduce((sum, t) => sum + pesos(t), 0),
    ),
    spending: roundCents(
      past.filter((t) => t.type === "expense").reduce((sum, t) => sum + pesos(t), 0),
    ),
    months: new Set(past.map((t) => t.occurred_on.slice(0, 7))).size,
  };
  if (!history.months && current.length) {
    // No full month yet: estimate one from this month and your schedule.
    const expenses = current.filter((t) => t.type === "expense");
    const scheduled = await getScheduledTransactionIds(expenses.map((t) => t.id));
    const first = current.reduce((min, t) => (t.occurred_on < min ? t.occurred_on : min), today);
    history =
      estimateMonth({
        items,
        today,
        dayToDay: expenses
          .filter((t) => !scheduled.has(t.id))
          .reduce((sum, t) => sum + pesos(t), 0),
        daysLogged: daysBetween(first, today) + 1,
      }) ?? history;
  }
  // Someone using your credit line (a transfer to a person) pays it themselves, so it isn't yours.
  const people = new Set((await getPeople({ includeArchived: true })).map((p) => p.id));
  const used = current
    .filter((t) => credit.has(t.account_id) && (t.type === "expense" || t.type === "transfer"))
    .filter((t) => !(t.type === "transfer" && t.to_account_id && people.has(t.to_account_id)))
    .reduce((sum, t) => sum + Number(t.amount), 0);
  return bnplCap({ history, items, start: inWallets, today, used });
}

/** Everything the forecast, Safe to spend and Due soon work from. */
export async function getPlanInputs(today: string, days: number): Promise<PlanInputs> {
  const [accounts, allRecurring, billPayments, planned, plans, people, mode, skips] =
    await Promise.all([
      getAccounts(),
      getRecurringItems(),
      getBillPayments(addDays(today, -LATE_BILL_DAYS)),
      getPlannedExpenses(today),
      getInstallmentPlans(),
      getPeople(),
      getStudentMode(),
      getSavingSkips(addDays(today, -LATE_BILL_DAYS)),
    ]);
  const savingSkips = skips === "missing" ? [] : skips;
  // Student mode: no payday, so no payday savings either. Both stay saved, hidden.
  const recurring = activeSavings(allRecurring, accounts).filter(
    (r) => !mode.student || (r.kind !== "payday" && r.kind !== "saving"),
  );
  // Someone else's plan on your credit line never touches your wallets, and a
  // salary loan comes off your payday instead (it's already lower).
  const installments = installmentInputs(plans.filter((p) => !p.personId && p.payBy !== "salary"));
  const until = addDays(today, days);
  const paydayAmounts = await payrollAmounts(recurring, today, until, salaryLoansOf(plans));
  // Bought on Atome: due when its bill is, not the day you buy.
  const lines = accounts.filter((a) => a.type === "credit_line");
  const items = sortItems([
    ...onCardBills(
      scheduledItems(
        { recurring, billPayments, planned, installments, paydayAmounts, savingSkips },
        today,
        until,
      ),
      lines,
    ),
    ...personItems(people, today, until),
  ]);
  return {
    accounts,
    inWallets: roundCents(
      accounts.filter((a) => countsAsSpending(a)).reduce((sum, a) => sum + a.balance, 0),
    ),
    // Dollar wallets count here, in pesos.
    setAside: pesoTotal(accounts.filter((a) => isSpendable(a.type) && !countsAsSpending(a))),
    payday: recurring.find((r) => r.kind === "payday") ?? null,
    people,
    items: await withPaidDates(items),
    student: mode.student,
    nextAllowance: upcomingAllowance(mode, today),
    allowanceReminder: upcomingAllowance(mode, addDays(today, -1)),
    rules: planRulesFor(mode, today),
    savingSkips: skips,
  };
}

/**
 * Day-to-day spending from spending wallets in `transactions` (today's, or
 * this week's). Bills, planned items and installments you paid or logged
 * don't count: the plan already held that money back. BNPL doesn't either:
 * it has its own caps.
 */
export async function getCashSpent(todays: Transaction[], accounts: Account[]): Promise<number> {
  const spending = new Set(accounts.filter((a) => countsAsSpending(a)).map((a) => a.id));
  const expenses = todays.filter((t) => t.type === "expense" && spending.has(t.accountId));
  if (!expenses.length) return 0;
  const scheduled = await getScheduledTransactionIds(expenses.map((t) => t.id));
  return roundCents(
    expenses.filter((t) => !scheduled.has(t.id)).reduce((sum, t) => sum + t.amount, 0),
  );
}

/**
 * Each BNPL line with a due day, for its caps: what you've put on it since
 * the start of the bill today's buys land on, and what you usually put on
 * it a day (the USUAL_DAYS before today). Only your own day-to-day buys
 * count, not scheduled items (already in the plan) or someone else's
 * purchase on your line.
 */
export async function getCapLines(accounts: Account[], today: string): Promise<CapLine[]> {
  // Credit cards are revolving, not BNPL: no cap and nothing held for new buys.
  const lines = accounts.filter(
    (a) => a.type === "credit_line" && a.dueDay && a.creditKind !== "card",
  );
  if (!lines.length) return [];
  const since = new Map(
    lines.map((a) => [
      a.id,
      billCycles({ id: a.id, dueDay: a.dueDay!, cutoffDay: a.cutoffDay ?? null }, today)[0]?.from ??
        today,
    ]),
  );
  const usualFrom = addDays(today, -USUAL_DAYS);
  const from = [...since.values(), usualFrom].sort()[0];
  const ids = new Set(lines.map((a) => a.id));
  const bought = (await getTransactions({ from, to: today })).filter(
    (t) => t.type === "expense" && ids.has(t.accountId),
  );
  const scheduled = await getScheduledTransactionIds(bought.map((t) => t.id));
  const theirs = bought.length
    ? new Set(
        (await getInstallmentPlans())
          .filter((p) => p.personId && p.sourceTxnId)
          .map((p) => p.sourceTxnId!),
      )
    : new Set<string>();
  const own = bought.filter((t) => !scheduled.has(t.id) && !theirs.has(t.id));
  const sum = (list: Transaction[]) => roundCents(list.reduce((total, t) => total + t.amount, 0));
  return lines.map((a) => ({
    id: a.id,
    name: a.name,
    dueDay: a.dueDay!,
    cutoffDay: a.cutoffDay ?? null,
    creditLeft:
      a.creditLimit && a.creditLimit > 0
        ? roundCents(Math.max(0, a.creditLimit + Math.min(0, a.balance)))
        : null,
    used: sum(own.filter((t) => t.accountId === a.id && t.occurredOn >= since.get(a.id)!)),
    usualPerDay:
      sum(
        own.filter(
          (t) => t.accountId === a.id && t.occurredOn >= usualFrom && t.occurredOn < today,
        ),
      ) / USUAL_DAYS,
  }));
}

/** The day each of these transactions happened, by id. */
export async function getTransactionDates(ids: string[]): Promise<Map<string, string>> {
  const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (!valid.length) return new Map();
  const supabase = await db();
  const { data, error } = await supabase
    .from("transactions")
    .select("id, occurred_on")
    .in("id", valid);
  if (error) throw dbError(error);
  return new Map(data.map((t) => [t.id as string, t.occurred_on as string]));
}

/**
 * What's scheduled to go through one account in the next `days`: pay landing
 * in it, bills and planned expenses paid from it, installments it pays, and
 * on a credit line, what you'll buy on it (at the bill it lands on). A
 * credit line's bill is one item, with the wallet most of it is paid from.
 */
export async function getScheduledFor(
  accountId: string,
  today: string,
  days = 60,
): Promise<ForecastItem[]> {
  const { items, accounts } = await getPlanInputs(today, days);
  return asLineBills(items, accounts).filter((i) => i.accountId === accountId);
}

/**
 * Adds the day each paid item's transaction happened (paidOn), so lists can
 * tell what was paid in advance. Only money going out that's paid and not
 * yet due needs it.
 */
async function withPaidDates(items: ForecastItem[]): Promise<ForecastItem[]> {
  const ids = [
    ...new Set(
      items.filter((i) => i.flow === "out" && i.transactionId).map((i) => i.transactionId!),
    ),
  ];
  if (!ids.length) return items;
  const supabase = await db();
  const { data, error } = await supabase
    .from("transactions")
    .select("id, occurred_on")
    .in("id", ids);
  // The dates are only for a tag: without them, everything still works.
  if (error) return items;
  const paidOn = new Map(data.map((t) => [t.id as string, t.occurred_on as string]));
  return items.map((i) =>
    i.transactionId && paidOn.has(i.transactionId)
      ? { ...i, paidOn: paidOn.get(i.transactionId) }
      : i,
  );
}

/** Plan › Scheduled: every recurring and planned item, and what's coming. */
export async function getScheduled(today: string) {
  const [accounts, allRecurring, billPayments, planned, plans, skips] = await Promise.all([
    getAccounts(),
    getRecurringItems(),
    getBillPayments(addDays(today, -LATE_BILL_DAYS)),
    getPlannedExpenses(today),
    getInstallmentPlans(),
    getSavingSkips(addDays(today, -LATE_BILL_DAYS)),
  ]);
  const savingSkips = skips === "missing" ? [] : skips;
  const recurring = activeSavings(allRecurring, accounts);
  // 45 days covers the next occurrence of every schedule.
  const until = addDays(today, 45);
  const paydayAmounts = await payrollAmounts(recurring, today, until, salaryLoansOf(plans));
  const items = scheduledItems(
    { recurring, billPayments, planned, paydayAmounts, savingSkips },
    today,
    until,
  );
  return { accounts, recurring, planned, items, payroll: paydayAmounts !== undefined };
}

const TXN_BASE =
  "id, type, amount, account_id, to_account_id, category, note, occurred_on, created_at";
const TXN_COLUMNS = `${TXN_BASE}, split_id`;
const TXN_WITH_TIME = `${TXN_COLUMNS}, occurred_time`;
const TXN_WITH_SUB = `${TXN_WITH_TIME}, subcategory`;
const TXN_ALL = `${TXN_WITH_SUB}, to_amount`;

type TxnRow = {
  id: string;
  type: TransactionType;
  amount: number | string;
  account_id: string;
  to_account_id: string | null;
  category: string | null;
  note: string | null;
  occurred_on: string;
  created_at?: string | null;
  split_id?: string | null;
  /** "15:42:00" (migration 0014). */
  occurred_time?: string | null;
  /** Migration 0015. */
  subcategory?: string | null;
  /** Migration 0017. */
  to_amount?: number | string | null;
};

function toTransaction(r: TxnRow): Transaction {
  return {
    id: r.id,
    type: r.type,
    amount: Number(r.amount),
    accountId: r.account_id,
    toAccountId: r.to_account_id,
    toAmount: r.to_amount == null ? null : Number(r.to_amount),
    category: r.category,
    subcategory: r.subcategory ?? null,
    note: r.note,
    occurredOn: r.occurred_on,
    createdAt: r.created_at ?? null,
    occurredTime: r.occurred_time ? r.occurred_time.slice(0, 5) : null,
    splitId: r.split_id ?? null,
  };
}

type Read<T> = PromiseLike<{ data: T; error: { code?: string; message: string } | null }>;

/**
 * Reads transactions with to_amount, subcategory, occurred_time and split_id,
 * dropping each while its migration (0017, 0015, 0014, 0012) hasn't been run (42703).
 * Without the time, rows show when they were logged; without split_id,
 * splits show record by record.
 */
async function readTxns<T>(run: (columns: string) => Read<T>) {
  let result = await run(TXN_ALL);
  for (const columns of [TXN_WITH_SUB, TXN_WITH_TIME, TXN_COLUMNS, TXN_BASE]) {
    if (result.error?.code !== "42703") break;
    result = await run(columns);
  }
  return result;
}

/** Newest first. `from` and `to` are inclusive dates; `accountId` limits it to one account. */
export async function getTransactions({
  from,
  to,
  search,
  limit,
  accountId,
}: {
  from?: string;
  to?: string;
  search?: string;
  limit?: number;
  accountId?: string;
} = {}): Promise<Transaction[]> {
  // It goes into a PostgREST filter string, so only ever a uuid.
  if (accountId && !/^[0-9a-f-]{36}$/i.test(accountId)) return [];
  // Strip characters that have meaning in a PostgREST filter.
  const term = search?.replace(/[%_,.()*\\:"]/g, " ").trim();
  const supabase = await db();
  // Supabase sends at most PAGE rows a request, so with no limit read page by
  // page; id last keeps the order the same between pages.
  const read = (page: number) =>
    readTxns((columns) => {
      let query = supabase
        .from("transactions")
        .select(columns)
        .order("occurred_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id");
      if (from) query = query.gte("occurred_on", from);
      if (to) query = query.lte("occurred_on", to);
      if (accountId) query = query.or(`account_id.eq.${accountId},to_account_id.eq.${accountId}`);
      if (term) {
        const sub = columns.includes("subcategory") ? `,subcategory.ilike.%${term}%` : "";
        query = query.or(`note.ilike.%${term}%,category.ilike.%${term}%${sub}`);
      }
      return limit ? query.limit(limit) : query.range(page * PAGE, page * PAGE + PAGE - 1);
    });
  const rows: TxnRow[] = [];
  for (let page = 0; ; page += 1) {
    const { data, error } = await read(page);
    if (error) throw dbError(error);
    rows.push(...(data as unknown as TxnRow[]));
    if (limit || (data as unknown[]).length < PAGE) break;
  }
  return rows.map(toTransaction);
}

/** The most rows Supabase sends for one request (`max_rows` in supabase/config.toml). */
const PAGE = 1000;

export async function getTransaction(id: string): Promise<Transaction | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await db();
  const { data, error } = await readTxns((columns) =>
    supabase.from("transactions").select(columns).eq("id", id).maybeSingle(),
  );
  if (error) throw dbError(error);
  return data ? toTransaction(data as unknown as TxnRow) : null;
}

/**
 * The subcategories you've typed before, by category, most used first.
 * Empty while migration 0015 hasn't been run.
 */
export async function getSubcategories(): Promise<Record<string, string[]>> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("transactions")
    .select("category, subcategory")
    .not("subcategory", "is", null)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error?.code === "42703") return {};
  if (error) throw dbError(error);
  return subcategoryOptions(data);
}

/** False while migration 0012 (transactions.split_id) hasn't been run. */
export async function hasSplitIds(): Promise<boolean> {
  const supabase = await db();
  const { error } = await supabase.from("transactions").select("split_id").limit(1);
  return error?.code !== "42703";
}

/** Every record of one split bill, your share first. Empty if there's no such split. */
export async function getSplit(splitId: string): Promise<Transaction[]> {
  if (!/^[0-9a-f-]{36}$/i.test(splitId)) return [];
  const supabase = await db();
  const { data, error } = await supabase
    .from("transactions")
    .select(TXN_COLUMNS)
    .eq("split_id", splitId)
    .order("created_at");
  if (error?.code === "42703") return [];
  if (error) throw dbError(error);
  const rows = (data as unknown as TxnRow[]).map(toTransaction);
  return [...rows.filter((t) => t.type === "expense"), ...rows.filter((t) => t.type !== "expense")];
}

/**
 * The split bills paid from one wallet or credit line, by split id: every
 * record, your share first. Empty while migration 0012 hasn't been run.
 */
export async function getSplitsPaidWith(accountId: string): Promise<Map<string, Transaction[]>> {
  const splits = new Map<string, Transaction[]>();
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) return splits;
  const supabase = await db();
  const { data, error } = await supabase
    .from("transactions")
    .select(TXN_COLUMNS)
    .eq("account_id", accountId)
    .not("split_id", "is", null)
    .order("created_at");
  if (error?.code === "42703") return splits;
  if (error) throw dbError(error);
  for (const t of (data as unknown as TxnRow[]).map(toTransaction)) {
    const list = splits.get(t.splitId!) ?? [];
    if (t.type === "expense") list.unshift(t);
    else list.push(t);
    splits.set(t.splitId!, list);
  }
  return splits;
}

/**
 * Purchases on a credit line that are on none of its bills: in what you owe,
 * but no plan was made from them (a grocery trip before checkout made one,
 * an expense moved onto the line in Edit, a bill taken off with Remove).
 * Newest first. Split bills aren't here: see getSplitsPaidWith.
 */
export async function getUnbilledPurchases(
  accountId: string,
  billed: Set<string>,
): Promise<Transaction[]> {
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) return [];
  const supabase = await db();
  const read = (columns: string) =>
    supabase
      .from("transactions")
      .select(columns)
      .eq("account_id", accountId)
      .eq("type", "expense")
      .is("split_id", null)
      .order("occurred_on", { ascending: false })
      .order("created_at", { ascending: false });
  const first = await read(TXN_WITH_SUB);
  // 42703: before migration 0015 there's no subcategory; before 0012, no splits to tell apart.
  const { data, error } = first.error?.code === "42703" ? await read(TXN_COLUMNS) : first;
  if (error?.code === "42703") return [];
  if (error) throw dbError(error);
  return (data as unknown as TxnRow[]).map(toTransaction).filter((t) => !billed.has(t.id));
}

/** Which bill a purchase on a credit line is on, for its row in Activity. */
export type BillTag = { label: string; missing: boolean };

/**
 * For each purchase on a credit line in `transactions`: "Dec 16 bill" (its next
 * unpaid payment), "bill paid", or "no bill" when it's in what you owe but on
 * none of the line's bills (see offBill). Split bills show their own breakdown.
 */
export async function getBillTags(
  transactions: Transaction[],
  accounts: Account[],
  today: string,
): Promise<Map<string, BillTag>> {
  const tags = new Map<string, BillTag>();
  const lines = new Map(accounts.filter((a) => a.type === "credit_line").map((a) => [a.id, a]));
  const purchases = transactions.filter(
    (t) => t.type === "expense" && !t.splitId && lines.has(t.accountId),
  );
  if (!purchases.length) return tags;

  const supabase = await db();
  const plans = await supabase
    .from("installment_plans")
    .select("id, source_txn_id")
    .in(
      "source_txn_id",
      purchases.map((t) => t.id),
    );
  if (plans.error) throw dbError(plans.error);
  const payments = plans.data.length
    ? await supabase
        .from("scheduled_payments")
        .select("plan_id, due_on, transfer_txn_id, fee_txn_id")
        .in(
          "plan_id",
          plans.data.map((p) => p.id),
        )
        .order("due_on")
    : { data: [], error: null };
  if (payments.error) throw dbError(payments.error);

  for (const plan of plans.data) {
    const next = payments.data.find(
      (p) => p.plan_id === plan.id && !p.transfer_txn_id && !p.fee_txn_id,
    );
    tags.set(plan.source_txn_id as string, {
      label: next ? `${formatShortDay(next.due_on, today)} bill` : "bill paid",
      missing: false,
    });
  }

  // On no bill: "no bill" only if what you owe still holds it, as the line's page lists it.
  const unchecked = [...new Set(purchases.filter((t) => !tags.has(t.id)).map((t) => t.accountId))];
  await Promise.all(
    unchecked.map(async (lineId) => {
      const line = lines.get(lineId)!;
      const [linePlans, splits] = await Promise.all([
        getInstallmentPlans(lineId),
        getSplitsPaidWith(lineId),
      ]);
      const billed = new Set(linePlans.flatMap((p) => (p.sourceTxnId ? [p.sourceTxnId] : [])));
      const off = offBill({
        owed: Math.max(0, -line.balance),
        plans: linePlans,
        splits,
        purchases: await getUnbilledPurchases(lineId, billed),
        line,
        today,
      });
      for (const t of off.purchases) tags.set(t.id, { label: "no bill", missing: true });
    }),
  );
  return tags;
}

/**
 * The expenses, income and transfers you log most often lately, most
 * frequent first. Amount, category, wallet and note must all match.
 */
export function templatesFrom(recent: Transaction[], walletIds: Set<string>, max = 4): Template[] {
  const seen = new Map<string, { template: Template; count: number; order: number }>();
  recent.forEach((t, order) => {
    if (!walletIds.has(t.accountId) || t.category === "adjustment") return;
    // Pesos to dollars depends on the day's rate: type it each time.
    if (t.toAmount !== null) return;
    if (t.toAccountId && !walletIds.has(t.toAccountId)) return;
    const key = [
      t.type,
      t.amount,
      t.category,
      t.subcategory ?? "",
      t.accountId,
      t.toAccountId,
      t.note ?? "",
    ].join("|");
    const hit = seen.get(key);
    if (hit) hit.count += 1;
    else {
      const template: Template = {
        type: t.type,
        amount: t.amount,
        accountId: t.accountId,
        toAccountId: t.toAccountId,
        toAmount: null,
        category: t.category,
        subcategory: t.subcategory,
        note: t.note,
      };
      seen.set(key, { template, count: 1, order });
    }
  });
  return [...seen.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, max)
    .map((s) => s.template);
}
