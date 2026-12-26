import Link from "next/link";
import { after, connection } from "next/server";
import { Suspense } from "react";
import { ForecastChart } from "@/components/forecast-chart";
import { Pong, type PongMood } from "@/components/pong";
import { savePushReminders } from "@/lib/push-snapshot";
import { getCapLines, getCashSpent, getPayroll, getPlanInputs, getTransactions } from "@/lib/data";
import { addDays, formatShortDay, today as getToday } from "@/lib/dates";
import { lowestBetween, nextUnreceivedPayday, type DayBalance } from "@/lib/forecast";
import { asLineBills } from "@/lib/line-bills";
import { formatPeso } from "@/lib/money";
import { billsByPayday } from "@/lib/office-days";
import { PERIOD_DAYS } from "@/lib/pay-periods";
import { PLAN_DAYS, planToday } from "@/lib/payment-plan";
import { BillsByPayday } from "./payment-sections";
import { PlanTabs, SegmentLinks } from "./plan-tabs";
import { Bone, CardSkeleton, PageLoading } from "@/components/skeleton";

export const metadata = { title: "Plan · Pong Money" };

const RANGES = [30, 60, 90];

// Design canvas 3.1: will my money last? Projected balance from paydays,
// recurring and planned income and expenses, the low point before payday, and
// which pay covers what. What to pay, and when, is in Bills.
export default function ForecastPage({ searchParams }: PageProps<"/plan">) {
  return (
    <div className="flex flex-col gap-4 lg:max-w-5xl">
      <h1 className="font-display text-3xl font-semibold">Plan</h1>
      <PlanTabs current="forecast" />
      <Suspense fallback={<ForecastSkeleton />}>
        <Forecast searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Forecast({ searchParams }: Pick<PageProps<"/plan">, "searchParams">) {
  const params = await searchParams;
  const days = RANGES.find((r) => String(r) === params.days) ?? 30;
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  // The whole plan and the paydays after it; the chart still stops at `days`.
  const [inputs, payroll, todays] = await Promise.all([
    getPlanInputs(today, Math.max(PLAN_DAYS, PERIOD_DAYS)),
    getPayroll(today),
    getTransactions({ from: today, to: today }),
  ]);
  const { accounts, inWallets, payday, rules, student, nextAllowance } = inputs;
  // Atome is one bill, not one row per purchase: what's on it is in Money.
  const items = asLineBills(inputs.items, accounts);
  // Paying or removing something here takes its phone reminder away.
  after(savePushReminders(items, today, inputs.allowanceReminder));

  if (!accounts.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-3xl bg-card px-6 py-10 text-center">
        <Pong mood="ask" size={110} decorative />
        <p className="max-w-xs text-sm text-muted">
          Add your wallets first. I&apos;ll project your balance from there.
        </p>
        <Link href="/setup" className="font-extrabold text-sea-dark underline">
          Set up wallets
        </Link>
      </div>
    );
  }

  // Same plan as Home and Bills: spending its daily amount, usual BNPL buys held on their bill days.
  const [cash, lines] = await Promise.all([
    getCashSpent(todays, accounts),
    getCapLines(accounts, today),
  ]);
  const { plan } = planToday({ inWallets, cash, items, today, lines, rules });
  const floor = plan.floor;
  const end = addDays(today, days);
  const forecastDays = plan.days.slice(0, days);
  const forecastLow = lowestBetween(forecastDays, today, end)!;
  // Student mode: the next allowance stands in for payday.
  const nextPayday = student
    ? nextAllowance
    : payday
      ? nextUnreceivedPayday(payday, items, today)
      : null;
  const paydays = student
    ? nextAllowance && nextAllowance < end
      ? [nextAllowance]
      : []
    : items.filter((i) => i.kind === "payday" && i.dueOn < end).map((i) => i.dueOn);
  const payWord = student ? "allowance" : "payday";
  // Office days need the payroll calculator, which pays each cutoff on its own payday.
  const records = payroll && payroll !== "missing" ? payroll : null;
  const byPayday = payday
    ? billsByPayday({ items, today, payday, inWallets, payroll: records })
    : [];
  const hasBills = byPayday.some((p) => p.bills.length || p.paidEarly.length);
  const lowBeforePayday = nextPayday ? lowestBetween(forecastDays, today, nextPayday) : null;
  const headsUp = lowBeforePayday ?? forecastLow;
  const pong = headsUpMood(headsUp, floor);
  const seeBills = (
    <Link
      href="/plan/payments"
      className="flex h-11 w-fit items-center text-sm font-extrabold text-sea-dark underline"
    >
      See and pay your bills
    </Link>
  );

  return (
    <div
      className={`flex flex-col gap-4 ${hasBills ? "lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start lg:gap-6" : "lg:max-w-3xl"}`}
    >
      <div className="flex flex-col gap-4">
        <SegmentLinks
          label="Forecast range"
          options={RANGES.map((r) => ({
            href: `/plan?days=${r}`,
            label: `${r} days`,
            current: r === days,
          }))}
        />

        <section className="flex flex-col gap-2 rounded-2xl bg-card px-4 pt-4 pb-3">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-lg font-semibold">Projected balance</h2>
            <span className="text-sm font-bold text-muted">now {formatPeso(inWallets)}</span>
          </div>
          <ForecastChart
            days={forecastDays}
            paydays={paydays}
            low={forecastLow}
            floor={floor}
            height={170}
            label={`Projected balance for the next ${days} days, from ${formatPeso(inWallets)} today. Lowest ${formatPeso(forecastLow.balance)} on ${formatShortDay(forecastLow.date, today)}.`}
          />
          <div className="flex justify-between text-xs font-bold text-muted">
            <span>Today</span>
            <span>{formatShortDay(addDays(today, days - 1), today)}</span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-0.5 w-4 bg-sea-mark" />
              Balance
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-3 w-0 border-l-2 border-dashed border-sun" />
              {student ? "Allowance" : "Payday"}
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted" />
              {formatPeso(floor)}
            </span>
          </div>
        </section>

        <section className="flex items-center gap-2 rounded-2xl bg-card py-2 pr-4 pl-2">
          <Pong mood={pong} size={64} decorative />
          <div className="flex flex-col gap-0.5">
            <h2 className="text-footnote font-extrabold text-muted">HEADS UP</h2>
            <p className="text-sm leading-snug">
              {lowBeforePayday ? `Lowest point before ${payWord} is ` : "Lowest point is "}
              <strong className={headsUp.balance < floor ? "text-coral-text" : ""}>
                {formatPeso(headsUp.balance)} on {formatShortDay(headsUp.date, today)}
              </strong>
              {nextPayday && headsUp.date === addDays(nextPayday, -1)
                ? `, the day before ${payWord}.`
                : "."}
              {headsUp.balance < 0 &&
                " You'd run out before then. Move a bill, or wait on big buys."}
            </p>
            {student && !nextAllowance && (
              <p className="text-footnote text-muted">
                No next allowance set.{" "}
                <Link href="/settings/allowance" className="font-extrabold text-sea-dark underline">
                  Set it
                </Link>
              </p>
            )}
            {!student && payday && payday.amount === null && (
              <p className="text-footnote text-muted">
                Your net pay isn&apos;t saved, so paydays add nothing here.{" "}
                <Link href="/settings/payday" className="font-extrabold text-sea-dark underline">
                  Add it
                </Link>
              </p>
            )}
            {!student && !payday && (
              <p className="text-footnote text-muted">
                No payday set.{" "}
                <Link href="/settings/payday" className="font-extrabold text-sea-dark underline">
                  Set payday
                </Link>
              </p>
            )}
          </div>
        </section>

        {!hasBills && seeBills}
      </div>

      {hasBills && (
        <div className="flex flex-col gap-2.5">
          <BillsByPayday periods={byPayday} accounts={accounts} today={today} />
          {seeBills}
        </div>
      )}
    </div>
  );
}

// The plan keeps its floor, so only dipping under it is news.
function headsUpMood(low: DayBalance, floor: number): PongMood {
  if (low.balance < 0) return "shocked";
  if (low.balance < floor) return "worried";
  return "happy";
}

/** Shaped like the forecast: the tabs' summary line, the chart card, the heads-up. */
function ForecastSkeleton() {
  return (
    <PageLoading>
      <Bone className="h-12 w-full rounded-xl" />
      <div aria-hidden="true" className="flex flex-col gap-3 rounded-2xl bg-card p-4">
        <Bone className="h-4 w-36" />
        <Bone className="h-40 w-full rounded-lg" />
        <Bone className="h-4 w-56 max-w-full" />
      </div>
      <CardSkeleton />
    </PageLoading>
  );
}
