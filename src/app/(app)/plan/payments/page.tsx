import Link from "next/link";
import { after, connection } from "next/server";
import { Suspense } from "react";
import { SeeBillItems } from "@/components/bill-items";
import { LogButton } from "@/components/log-button";
import {
  getCapLines,
  getCashSpent,
  getPlanInputs,
  getTransactions,
  type Account,
} from "@/lib/data";
import { savePushReminders } from "@/lib/push-snapshot";
import { addDays, formatRelativeDay, formatShortDay, today as getToday } from "@/lib/dates";
import { nextUnreceivedPayday, type ForecastItem } from "@/lib/forecast";
import { asLineBills } from "@/lib/line-bills";
import { formatPeso } from "@/lib/money";
import {
  breathers,
  earliestToPay,
  isBnplBill,
  nextSegment,
  planToday,
  PLAN_DAYS,
  type PaymentPlan,
} from "@/lib/payment-plan";
import { findShortfall, shortfallTitle } from "@/lib/shortfall";
import { aheadCandidates } from "@/lib/pay-ahead";
import { PERIOD_DAYS, paymentsByPeriod } from "@/lib/pay-periods";
import { ShareOfPay } from "../payment-sections";
import { BillsViews, PlanTabs } from "../plan-tabs";
import { PayAheadCalendar } from "./pay-ahead-calendar";
import { CardSkeleton, PageLoading, RowsSkeleton } from "@/components/skeleton";

export const metadata = { title: "Bills · Pong Money" };

// Plan › Bills: the payment plan. Pong's daily amount, then every payment in order. Pay is
// green when it's safe to pay today (even early), grey with the first safe
// day when it isn't; BNPL bills only on their due day, with each bill's cap
// for new buys held on it. A long gap with nothing due gets a "Breathe" line.
// Under the list, how much of your pay goes to BNPL and loans.
// Calendar: plan the day you'll pay each loan payment or bill ahead (pay-ahead-calendar.tsx).
export default function PaymentsPage({ searchParams }: PageProps<"/plan/payments">) {
  return (
    <div className="flex flex-col gap-4 lg:max-w-3xl">
      <h1 className="font-display text-3xl font-semibold">Plan</h1>
      <PlanTabs current="bills" />
      <Suspense fallback={<BillsViews current="list" />}>
        <Views searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<PaymentsSkeleton />}>
        <Payments searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

type Search = Pick<PageProps<"/plan/payments">, "searchParams">;

/** Apart from the bills, so it stays put while they load. */
async function Views({ searchParams }: Search) {
  return <BillsViews current={(await searchParams).view === "calendar" ? "calendar" : "list"} />;
}

async function Payments({ searchParams }: Search) {
  const calendar = (await searchParams).view === "calendar";
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const [inputs, todays] = await Promise.all([
    getPlanInputs(today, Math.max(PLAN_DAYS, PERIOD_DAYS)),
    getTransactions({ from: today, to: today }),
  ]);
  const { accounts, inWallets, payday, rules, student, nextAllowance, allowanceReminder } = inputs;
  // Atome is one bill, not one row per purchase: what's on it is in Money.
  const allItems = asLineBills(inputs.items, accounts);
  // Paying or removing something here takes its phone reminder away.
  after(savePushReminders(allItems, today, allowanceReminder));
  // The list and calendar show what the plan covers; the share of pay looks further.
  const end = addDays(today, PLAN_DAYS);
  const items = allItems.filter((i) => i.dueOn < end);
  if (!accounts.length) {
    return (
      <p className="rounded-2xl bg-card px-4 py-3 text-sm text-muted">
        Add your wallets first.{" "}
        <Link href="/setup" className="font-extrabold text-sea-dark underline">
          Set up wallets
        </Link>
      </p>
    );
  }
  const [cash, lines] = await Promise.all([
    getCashSpent(todays, accounts),
    getCapLines(accounts, today),
  ]);
  const { plan, held, capPerDay, start } = planToday({
    inWallets,
    cash,
    items,
    today,
    lines,
    rules,
  });
  // BNPL bills are paid on their due day; a credit card can be paid early.
  const creditLines = new Set(
    accounts.filter((a) => a.type === "credit_line" && a.creditKind !== "card").map((a) => a.id),
  );
  if (calendar) {
    // Student mode: the next allowance stands in for payday.
    const paydays = [
      ...new Set([
        ...items
          .filter((i) => i.kind === "payday" && !i.transactionId && i.dueOn > today)
          .map((i) => i.dueOn),
        ...(nextAllowance ? [nextAllowance] : []),
      ]),
    ].sort();
    return (
      <PayAheadCalendar
        start={start}
        items={items}
        held={held}
        candidates={aheadCandidates(items, creditLines, today)}
        today={today}
        paydays={paydays}
        accounts={accounts}
        rules={rules}
      />
    );
  }
  const next = nextSegment(plan);
  const shortfall = findShortfall({ start: inWallets, items, today, rules });
  // Paid and received items are done: they're off the list (undo is on the wallet's page).
  const shown = [...items, ...held].filter((i) => !i.transactionId && i.dueOn < end);
  const dateOf = (i: ForecastItem) => (i.dueOn < today ? today : i.dueOn);
  const dates = [...new Set(shown.map(dateOf))].sort();
  const balance = new Map(plan.days.map((d) => [d.date, d.balance]));
  const gaps = breathers(dates, today);
  const gapAfter = (date: string | null) => gaps.find((g) => g.after === date);
  // Student mode: the next allowance stands in for payday.
  const nextPayday = student
    ? nextAllowance
    : payday
      ? nextUnreceivedPayday(payday, allItems, today)
      : null;

  return (
    <div className="flex flex-col gap-2">
      <section className="flex flex-col gap-2.5 rounded-2xl bg-sea p-4 text-white">
        <div className="grid grid-cols-2 gap-2">
          <Stretch
            label={`Now – ${formatShortDay(addDays(plan.segments[0].until, -1), today)}`}
            perDay={plan.perDay}
          />
          {next && (
            <Stretch label={`From ${formatShortDay(next.from, today)}`} perDay={next.perDay} />
          )}
        </div>
        <p className="text-footnote text-sea-text">
          {shortfall
            ? shortfallTitle(shortfall, today)
            : plan.short
              ? "Short · bills ahead need more than you have"
              : `Lowest ${formatPeso(plan.lowest.balance)} · ${formatShortDay(plan.lowest.date, today)}`}
          {lines.length > 0 && ` · BNPL ${formatPeso(capPerDay)} a day each`}
        </p>
        {shortfall && (
          <Link
            href="/shortfall"
            className="flex min-h-11 items-center justify-center rounded-xl bg-sun px-4 font-extrabold text-ink"
          >
            Fix it
          </Link>
        )}
      </section>

      {gapAfter(null) && <Breathe days={gapAfter(null)!.days} />}
      {dates.map((date) => {
        const gap = gapAfter(date);
        return (
          <div key={date} className="flex flex-col gap-2">
            <section
              aria-label={formatRelativeDay(date, today)}
              className="rounded-2xl bg-card px-4 py-2"
            >
              <div className="flex items-baseline justify-between gap-3 py-1">
                <h2 className="font-display text-lg font-semibold">
                  {formatRelativeDay(date, today)}
                </h2>
                {balance.has(date) && (
                  <span
                    className={`text-footnote font-bold ${balance.get(date)! < 0 ? "text-coral-text" : "text-muted"}`}
                  >
                    {formatPeso(balance.get(date)!)} left
                  </span>
                )}
              </div>
              <ul className="flex flex-col">
                {shown
                  .filter((i) => dateOf(i) === date)
                  .sort((a, b) => (a.flow === b.flow ? 0 : a.flow === "in" ? -1 : 1))
                  .map((item) => (
                    <PaymentRow
                      key={item.key}
                      item={item}
                      plan={plan}
                      accounts={accounts}
                      creditLines={creditLines}
                      today={today}
                    />
                  ))}
              </ul>
            </section>
            {gap && <Breathe days={gap.days} />}
          </div>
        );
      })}
      {!dates.length && (
        <p className="rounded-2xl bg-card px-4 py-3 text-sm text-muted">
          Nothing to pay in the next {PLAN_DAYS} days.{" "}
          <Link href="/plan/scheduled" className="font-extrabold text-sea-dark underline">
            Add bills &amp; income
          </Link>
        </p>
      )}
      <ShareOfPay
        periods={paymentsByPeriod({ items: allItems, today, nextPayday })}
        today={today}
      />
    </div>
  );
}

function Stretch({ label, perDay }: { label: string; perDay: number }) {
  return (
    <div className="rounded-xl bg-sea-deep px-3 py-2">
      <p className="text-xs font-extrabold text-sea-text">{label}</p>
      <p className="font-display text-2xl font-semibold">{formatPeso(perDay)} a day</p>
    </div>
  );
}

function Breathe({ days }: { days: number }) {
  return (
    <div className="flex items-center gap-2.5 px-1 py-1 text-sea-dark" role="note">
      <span aria-hidden="true" className="flex-1 border-t-2 border-dashed border-line" />
      <span className="text-xs font-extrabold whitespace-nowrap">Breathe · {days} days</span>
      <span aria-hidden="true" className="flex-1 border-t-2 border-dashed border-line" />
    </div>
  );
}

function PaymentRow({
  item,
  plan,
  accounts,
  creditLines,
  today,
}: {
  item: ForecastItem;
  plan: PaymentPlan;
  accounts: Account[];
  creditLines: Set<string>;
  today: string;
}) {
  if (item.key.startsWith("cap|")) {
    // What you usually put on a BNPL line, held on the bill's due day.
    return (
      <li className="flex items-center gap-3 border-t border-line-soft py-2.5">
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className="truncate font-bold text-muted">{item.name}</span>
          <span className="rounded-full bg-sun-tint px-2 text-xs font-extrabold text-sun-text">
            Cap
          </span>
        </span>
        <span className="font-display text-lg font-semibold text-muted">
          about {formatPeso(item.amount!)}
        </span>
      </li>
    );
  }
  const incoming = item.flow === "in";
  const late = item.dueOn < today;
  const wallet = accounts.find((a) => a.id === item.accountId)?.name;
  // BNPL bills stay on their due day; everything else can go early when there's room.
  const earliest =
    incoming || item.dueOn <= today
      ? today
      : isBnplBill(item, creditLines)
        ? item.dueOn
        : earliestToPay(item, plan, today);
  // Pay and income get their button a week ahead, as on Home. So does a bill with no amount
  // yet: there's nothing to check against the plan until you type it.
  const soon = item.dueOn < addDays(today, 7);
  const canLog = incoming || item.amount === null ? soon : earliest === today;
  // Set up in Manage. A loan, a BNPL bill or utang is changed on its own page in Money.
  const editable = item.kind === "planned" || item.kind === "bill" || item.kind === "income";
  const boughtOn = item.boughtOn
    ? `Bought ${formatShortDay(item.boughtOn, today)} on ${accounts.find((a) => a.id === item.lenderId)?.name ?? "your card"}, paid with its bill`
    : null;
  return (
    <li className="flex items-center gap-3 border-t border-line-soft py-2.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className={`truncate font-bold ${incoming ? "text-sea-dark" : ""}`}>
            {item.name}
            {item.estimate && <span className="font-normal text-muted"> (est.)</span>}
          </span>
          {late && (
            <span className="rounded-full bg-coral-tint px-2 text-xs font-extrabold text-coral-text">
              Late
            </span>
          )}
          {!incoming && (item.fee ?? 0) >= 1 ? (
            <span className="rounded-full bg-sea-tint px-2 text-xs font-extrabold text-sea-dark">
              Strategic
            </span>
          ) : null}
        </span>
        {boughtOn ? (
          <span className="text-footnote text-muted">{boughtOn}</span>
        ) : (
          wallet && !item.billIds && <span className="text-footnote text-muted">{wallet}</span>
        )}
        <SeeBillItems item={item} />
        {editable && (
          <Link
            href={`/plan/scheduled?edit=${item.id}`}
            aria-label={`Edit ${item.name}`}
            className="tap w-fit text-footnote font-extrabold text-sea-dark"
          >
            Edit
          </Link>
        )}
      </span>
      {item.amount === null ? (
        <span className="text-right text-footnote text-muted">Amount not set</span>
      ) : (
        <span className={`font-display text-lg font-semibold ${incoming ? "text-sea" : ""}`}>
          {incoming ? "+" : ""}
          {formatPeso(item.amount)}
        </span>
      )}
      {canLog ? (
        <LogButton item={item} accounts={accounts} />
      ) : incoming || item.amount === null ? null : (
        <span className="flex shrink-0 flex-col items-center gap-0.5">
          <span
            aria-disabled="true"
            title={`Safe to pay from ${formatShortDay(earliest, today)}`}
            className="flex h-11 min-w-[100px] items-center justify-center rounded-full bg-key px-3 text-footnote font-extrabold text-muted"
          >
            Pay
          </span>
          <span className="text-xs font-extrabold text-muted">
            {formatShortDay(earliest, today)}
          </span>
        </span>
      )}
    </li>
  );
}

/** Shaped like the list: the summary card, then the weeks of bills. */
function PaymentsSkeleton() {
  return (
    <PageLoading className="flex flex-col gap-2">
      <CardSkeleton />
      <RowsSkeleton rows={3} />
      <RowsSkeleton rows={3} />
    </PageLoading>
  );
}
