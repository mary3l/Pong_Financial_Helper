import { connection } from "next/server";
import { Suspense } from "react";
import {
  getAccounts,
  getInstallmentPlans,
  getPaydayRows,
  getPayroll,
  getRecurringItems,
} from "@/lib/data";
import { addDays, formatMonthName, isValidDate, today as getToday } from "@/lib/dates";
import { formatPeso } from "@/lib/money";
import {
  allowanceName,
  cutoffContaining,
  cutoffFor,
  cutoffRuleOf,
  formatCutoff,
  isWeeklySalary,
  nextCutoff,
  pageRule,
  paySummary,
  paydayFor,
  paydaysIn,
  previousCutoff,
  salaryLoansOf,
} from "@/lib/payroll";
import { EstimatedPay } from "./estimated-pay";
import { PayrollManager } from "./payroll-manager";
import { CardSkeleton, PageLoading, RowsSkeleton } from "@/components/skeleton";

export const metadata = { title: "Estimated Pay · Pong Money" };

// Each payday of the month and what it should bring: your salary ÷ the
// paydays, or the days you worked, minus what your office takes, plus PERA.
// Below it, the days each payday pays for, what's taken, and how your pay is
// set up. ?month=2027-01 shows that month's paydays, ?cutoff=2026-11-18 the
// days of the cutoff with that day (and its payday's month).
export default function PayrollPage({ searchParams }: PageProps<"/payroll">) {
  return (
    <div className="flex flex-col gap-4 lg:max-w-4xl">
      <h1 className="font-display text-3xl font-semibold">Estimated Pay</h1>
      <Suspense
        fallback={
          <PageLoading>
            <CardSkeleton />
            <RowsSkeleton rows={5} />
          </PageLoading>
        }
      >
        <Payroll searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Payroll({ searchParams }: Pick<PageProps<"/payroll">, "searchParams">) {
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const [params, payroll, recurring, plans, accounts] = await Promise.all([
    searchParams,
    getPayroll(today),
    getRecurringItems(),
    getInstallmentPlans(),
    getAccounts(),
  ]);
  const payday = recurring.find((r) => r.kind === "payday") ?? null;
  const records =
    payroll && payroll !== "missing" ? { ...payroll, salaryLoans: salaryLoansOf(plans) } : null;
  // Cutoffs follow your payday: weeks, months, or your own two a month (3–17
  // and 18–2), moved ones included. Daily pay shows a week at a time.
  const daily = payday?.frequency === "daily";
  const rule = cutoffRuleOf({ ...records?.settings, frequency: payday?.frequency });
  const page = pageRule(rule);

  // The days on screen, and the month of paydays: each follows the other.
  const cutoff =
    typeof params.cutoff === "string" && isValidDate(params.cutoff) ? params.cutoff : null;
  const asked =
    typeof params.month === "string" && isValidDate(`${params.month}-01`) ? params.month : null;
  const thisMonth = today.slice(0, 7);
  const firstPayday = asked && asked !== thisMonth && payday ? paydaysIn(asked, payday)[0] : null;
  const period = cutoffContaining(
    cutoff ?? (firstPayday && !daily ? cutoffFor(firstPayday, rule).start : today),
    page,
  );
  const month =
    asked ?? (cutoff && payday && !daily ? paydayFor(period, payday, rule).slice(0, 7) : thisMonth);

  // The day each SSS, PhilHealth and Pag-IBIG bill is due: which pay it comes out of.
  const contributionDays = Object.fromEntries(
    recurring.filter((r) => r.payrollKey).map((r) => [r.payrollKey!, r.day1]),
  );
  const from = daily ? period.start : `${month}-01`;
  const until = daily ? addDays(period.end, 1) : `${shiftMonth(month, 1)}-01`;
  const rows = payday ? await getPaydayRows(recurring, from, until, today) : [];
  const computed = records !== null && !records.settings.varies;
  const editable =
    computed && !daily && rows.length > 0 && isWeeklySalary(records, rows.at(-1)!.date);

  return (
    <>
      {payday && payroll !== "missing" && (
        <EstimatedPay
          key={from}
          title={daily ? formatCutoff(period, today) : formatMonthName(month, today)}
          previous={
            daily
              ? `/payroll?cutoff=${previousCutoff(period, page).start}`
              : `/payroll?month=${shiftMonth(month, -1)}`
          }
          next={
            daily
              ? `/payroll?cutoff=${nextCutoff(period, page).start}`
              : `/payroll?month=${shiftMonth(month, 1)}`
          }
          rows={rows}
          summary={
            computed
              ? paySummary(
                  records,
                  payday,
                  rows.map((r) => r.date),
                  today,
                )
              : null
          }
          allowanceName={allowanceName(records?.settings.employment)}
          month={editable ? month : null}
          typed={Boolean(records?.months?.[month])}
          note={
            computed
              ? null
              : payday.amount !== null
                ? payday.amountVaries
                  ? `Your last pay was ${formatPeso(payday.amount)}, so Pong uses that as a guess.`
                  : "The net pay you set in Payday and regular bills."
                : "Type what came in on payday, and Pong uses it as the guess for the next one."
          }
          accounts={accounts}
          today={today}
        />
      )}
      <PayrollManager
        key={period.start}
        today={today}
        period={period}
        records={records}
        missing={payroll === "missing"}
        contributionDays={contributionDays}
        payday={payday}
        accounts={accounts}
      />
    </>
  );
}

/** "2027-01" and -1 is "2026-12". */
function shiftMonth(month: string, by: number): string {
  const [year, m] = month.split("-").map(Number);
  const index = year * 12 + m - 1 + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
