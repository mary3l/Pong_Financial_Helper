import Link from "next/link";
import { cookies } from "next/headers";
import { after, connection } from "next/server";
import { Suspense, cache } from "react";
import { SeeBillItems } from "@/components/bill-items";
import { DisplayNameForm } from "@/components/display-name-form";
import { ForecastChart } from "@/components/forecast-chart";
import { CalculatorIcon, ChevronIcon, GroceryIcon, ScaleIcon, TrendIcon } from "@/components/icons";
import { LogButton } from "@/components/log-button";
import { DidPayComeIn } from "@/components/pay-prompt";
import { Pong } from "@/components/pong";
import { Bone, PageLoading, RowsSkeleton } from "@/components/skeleton";
import { TransactionList } from "@/components/transaction-list";
import { getCurrentUser, getStudentMode } from "@/lib/auth";
import { creditRoom } from "@/lib/bnpl";
import { categoryInfo, categoryLabel } from "@/lib/categories";
import { goalRows } from "@/lib/goal-rows";
import {
  getBillTags,
  getBudgetPeriod,
  getBudgets,
  getGoals,
  getUserCategories,
  getCapLines,
  getCashSpent,
  getPayPrompt,
  getPlanInputs,
  getTransactions,
  withoutArchived,
  type Account,
} from "@/lib/data";
import {
  addDays,
  formatLongDay,
  formatRelativeDay,
  formatShortDay,
  today as getToday,
} from "@/lib/dates";
import {
  isLate,
  itemLabel,
  lowestBetween,
  nextUnreceivedPayday,
  payText,
  type ForecastItem,
} from "@/lib/forecast";
import { getUsdRate } from "@/lib/fx";
import { dueText } from "@/lib/installments";
import { asLineBills } from "@/lib/line-bills";
import {
  accountTypeLabel,
  formatBalance,
  formatMoney,
  formatPeso,
  fxGain,
  isDebt,
  isSpendable,
  pesoTotal,
  pesoValue,
  pesoWalletsOnly,
  purposeLabel,
  roundCents,
} from "@/lib/money";
import { NOT_YET_COOKIE, saidNotYet } from "@/lib/pay-prompt";
import { PLAN_DAYS, planToday, weekStartOf } from "@/lib/payment-plan";
import { isContribution } from "@/lib/payroll";
import { dueDate, isOverdue } from "@/lib/people";
import { savePushReminders } from "@/lib/push-snapshot";
import { findShortfall } from "@/lib/shortfall";
import { saveWidgetSnapshot } from "@/lib/widget-snapshot";
import { SafeToSpendCard, pongSays } from "./safe-to-spend-card";

// Design canvas 2.1: Safe to spend (with its breakdown), Late and Next 7 days (bills and
// expenses with Pay, pay and income with Add income), the next 30 days,
// wallet balances and today's activity.
//
// The layout, headings and links show at once; each card fills in as soon as
// its own data is ready, so Safe to spend doesn't wait on the dollar rate or
// on goals. The loaders below are cache()d, so the cards share one read.
export default function HomePage() {
  return (
    <div className="flex flex-col gap-5">
      {/* A sheet over the page: it takes no room, so nothing waits for it. */}
      <Suspense fallback={null}>
        <PayQuestion />
      </Suspense>
      <Suspense fallback={<HeaderSkeleton />}>
        <Header />
      </Suspense>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-5">
          <Suspense fallback={<SafeToSpendSkeleton />}>
            <SafeToSpend />
          </Suspense>

          {/* A big Pong stands behind the card, peeking over its top edge: the
              card, drawn after him, hides all of him below his eyes. At 240px
              his sprout starts ~55px down the drawing and his eyes end ~131px
              down, so he sits 52px up (the top of the drawing is empty, so
              nothing shows over the card above) and the card starts 80px down,
              just under his eyes. */}
          <div className="relative pt-20">
            <Pong
              mood="peek"
              size={240}
              decorative
              className="pong-peek pointer-events-none absolute -top-[52px] left-[14%]"
            />
            {/* Opens as a dialog over Home: see @modal/(.)afford. */}
            <Link
              href="/afford"
              className="relative flex min-h-[76px] items-center gap-3 rounded-2xl bg-sun-tint py-3.5 pr-3.5 pl-5 text-ink transition-transform active:scale-[0.99]"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-display text-lg leading-tight font-semibold">
                  Can I afford this?
                </span>
                <span className="text-footnote leading-snug text-muted">
                  Check a purchase before you buy it
                </span>
              </span>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-sun text-ink shadow-[0_3px_0_rgba(0,0,0,0.12)]">
                <ChevronIcon size={22} />
              </span>
            </Link>
          </div>

          <Suspense fallback={null}>
            <Overdue />
          </Suspense>

          <Suspense
            fallback={
              <NextDays>
                <RowsSkeleton rows={3} />
              </NextDays>
            }
          >
            <ComingUp />
          </Suspense>

          <section aria-labelledby="tools-heading" className="flex flex-col gap-2.5 lg:hidden">
            <h2 id="tools-heading" className="font-display text-xl font-semibold">
              Tools
            </h2>
            <ul className="flex gap-2">
              <Tool href="/grocery" name="Grocery mode" label="Grocery" Icon={GroceryIcon} />
              <Tool href="/compare" name="Compare prices" label="Compare" Icon={ScaleIcon} />
              <Tool href="/insights" name="Insights" label="Insights" Icon={TrendIcon} />
              <Suspense fallback={<li className="flex-1 rounded-2xl bg-card" />}>
                <MyPayTool />
              </Suspense>
            </ul>
          </section>

          <section aria-labelledby="wallets-heading" className="flex flex-col gap-2.5">
            <div className="flex items-baseline justify-between">
              <h2 id="wallets-heading" className="font-display text-xl font-semibold">
                Wallets
              </h2>
              <Link href="/money" className="tap text-sm font-extrabold text-sea">
                Money ›
              </Link>
            </div>
            <Suspense fallback={<RowsSkeleton rows={2} />}>
              <Wallets />
            </Suspense>
          </section>
        </div>

        <div className="flex flex-col gap-5">
          <Suspense fallback={<ForecastSkeleton />}>
            <Forecast />
          </Suspense>

          {/* Shows only when there are goals or budgets, so nothing stands in
              for it: a box that then vanished would make the page jump. */}
          <Suspense fallback={null}>
            <GoalsBudgetsCard />
          </Suspense>

          <section aria-labelledby="today-heading" className="flex flex-col gap-2.5">
            <div className="flex items-baseline justify-between">
              <h2 id="today-heading" className="font-display text-xl font-semibold">
                Today
              </h2>
              <Link href="/activity" className="tap text-sm font-extrabold text-sea">
                See all ›
              </Link>
            </div>
            <Suspense fallback={<RowsSkeleton rows={2} />}>
              <TodayList />
            </Suspense>
          </section>

          <Suspense fallback={null}>
            <DollarsCard />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

/** A shortcut to a tool. On wide screens the sidebar has them. */
function Tool({
  href,
  name,
  label,
  Icon,
}: {
  href: string;
  /** Its full name, starting with the short one on the button. */
  name: string;
  label: string;
  Icon: typeof GroceryIcon;
}) {
  return (
    <li className="min-w-0 flex-1">
      <Link
        href={href}
        aria-label={name}
        className="flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-2xl bg-card px-1 py-2 text-footnote font-extrabold text-ink transition-transform active:scale-[0.98]"
      >
        <span className="text-sea-dark">
          <Icon size={24} />
        </span>
        {label}
      </Link>
    </li>
  );
}

/** Student mode has no My pay. */
async function MyPayTool() {
  const { student } = await getStudentMode();
  if (student) return null;
  return <Tool href="/payroll" name="My pay" label="My pay" Icon={CalculatorIcon} />;
}

async function Header() {
  const user = await getCurrentUser();
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold text-muted">{formatLongDay(getToday())}</span>
        <h1 className="font-display text-3xl font-semibold">
          {user.name ? `Kumusta, ${user.name}!` : "Kumusta!"}
        </h1>
      </div>

      {!user.name && (
        <section className="rounded-3xl bg-card p-5">
          <DisplayNameForm
            initialName={null}
            label="What should I call you?"
            hint="Pick any name or nickname. You can change it later in Settings."
          />
        </section>
      )}
    </>
  );
}

// Loaders, once per request each (React cache), shared by the cards below.

/** Today's date. Read the clock only at request time (Cache Components). */
const loadToday = cache(async () => {
  await connection();
  return getToday();
});

const loadPlan = cache(async () => getPlanInputs(await loadToday(), PLAN_DAYS));

const loadTodays = cache(async () => {
  const today = await loadToday();
  return getTransactions({ from: today, to: today });
});

/** Today's share of the week's plan, and the 30-day balance forecast. */
const loadDay = cache(async () => {
  const today = await loadToday();
  const monday = weekStartOf(today);
  const [plan, todays, earlierThisWeek] = await Promise.all([
    loadPlan(),
    loadTodays(),
    monday < today ? getTransactions({ from: monday, to: addDays(today, -1) }) : [],
  ]);
  const { accounts, inWallets, items, rules } = plan;
  const [cash, spentThisWeek, lines] = await Promise.all([
    getCashSpent(todays, accounts),
    getCashSpent(earlierThisWeek, accounts),
    getCapLines(accounts, today),
  ]);
  const day = planToday({ inWallets, cash, items, today, lines, spentThisWeek, rules });
  // The home screen widget shows this too (0020_widget_safe_to_spend.sql).
  // This morning's pace: the widget takes today's spending off it itself.
  // Started now, while the request's cookies can still be read, but Home
  // doesn't wait for it: after() only keeps the server up until it's done.
  after(saveWidgetSnapshot({ perDay: day.week.morningPace, until: day.week.until }, today));
  // And the phone notifications (0033_push_notifications.sql).
  after(savePushReminders(asLineBills(items, accounts), today, plan.allowanceReminder));
  return { today, plan, day };
});

async function SafeToSpend() {
  const { today, plan, day } = await loadDay();
  const { accounts, setAside, payday, student, nextAllowance } = plan;
  const limitLeft = roundCents(
    creditRoom(accounts).reduce((sum, l) => sum + (l.creditLeft ?? 0), 0),
  );
  const pong = pongSays(day, {
    hasWallets: accounts.length > 0,
    hasPayday: Boolean(payday),
    student,
    nextAllowance,
    // From what's in your wallets now, with today's spending already out.
    shortfall: findShortfall({
      start: plan.inWallets,
      // A card's bill by its name, not one purchase on it.
      items: asLineBills(plan.items, accounts),
      today,
      rules: plan.rules,
    }),
    today,
  });
  return (
    <SafeToSpendCard
      day={day}
      pong={pong}
      setAside={setAside}
      limitLeft={limitLeft}
      today={today}
      student={student}
      nextAllowance={nextAllowance}
    />
  );
}

const loadWaitingPay = cache(async () => getPayPrompt(await loadToday()));

/** Opens over Home on a payday: did your pay come in? Not after you said "Not yet" today. */
async function PayQuestion() {
  const [today, waiting, jar, { accounts }] = await Promise.all([
    loadToday(),
    loadWaitingPay(),
    cookies(),
    loadPlan(),
  ]);
  if (!waiting || saidNotYet(jar.get(NOT_YET_COOKIE)?.value, waiting.item.key, today)) return null;
  return <DidPayComeIn key={waiting.item.key} {...waiting} accounts={accounts} today={today} />;
}

async function Overdue() {
  const [today, { people }] = await Promise.all([loadToday(), loadPlan()]);
  const overdue = people.filter((p) => isOverdue(p, today));
  if (!overdue.length) return null;
  return (
    <section
      aria-label="Overdue pautang"
      className="flex flex-col gap-1 rounded-2xl bg-coral-tint px-4 py-3"
    >
      {overdue.map((p) => (
        <p key={p.id} className="text-sm">
          <strong>{p.name}</strong>&apos;s {formatPeso(p.balance)} was due{" "}
          {formatShortDay(dueDate(p)!, today)}.{" "}
          <Link href={`/money/people/${p.id}`} className="font-extrabold text-coral-text underline">
            Remind {p.name}
          </Link>
        </p>
      ))}
    </section>
  );
}

/** The heading over what's due soon: the same while it loads. */
function NextDays({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby="due-heading" className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between">
        <h2 id="due-heading" className="font-display text-xl font-semibold">
          Next 7 days
        </h2>
        <Link href="/plan/payments" className="tap text-sm font-extrabold text-sea">
          All bills ›
        </Link>
      </div>
      {children}
    </section>
  );
}

/** What's late, with its total, then what comes in and goes out in the next 7 days. */
async function ComingUp() {
  const [today, { items: all, accounts }, waiting] = await Promise.all([
    loadToday(),
    loadPlan(),
    loadWaitingPay(),
  ]);
  // Atome is one row, not one per purchase: what's on its bill is in Money.
  const items = asLineBills(all, accounts);
  // Everything still to come in the next 7 days, plus what's late, on its own above.
  // Once received or paid it's done and drops off (Plan still has its undo).
  const weekOut = addDays(today, 7);
  const soon = items.filter((i) => i.dueOn < weekOut && !i.transactionId);
  // A payday from a few days ago you haven't added yet stays, first.
  const open =
    waiting && !soon.some((i) => i.key === waiting.item.key) ? [waiting.item, ...soon] : soon;
  const late = open.filter((i) => isLate(i, today));
  const dueSoon = open.filter((i) => !isLate(i, today));
  const lateTotal = roundCents(late.reduce((sum, i) => sum + (i.amount ?? 0), 0));
  // A bill with no amount saved, or one that changes: the total isn't exact.
  const about = late.some((i) => i.estimate || i.amount === null);
  const hasScheduled = items.some((i) => i.kind !== "planned");
  const rows = (list: ForecastItem[]) => (
    <ul className="flex flex-col">
      {list.map((item) => (
        <DueRow key={item.key} item={item} accounts={accounts} today={today} />
      ))}
    </ul>
  );
  return (
    <>
      {late.length > 0 && (
        <section aria-labelledby="late-heading" className="flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between text-coral-text">
            <h2 id="late-heading" className="font-display text-xl font-semibold">
              Late
            </h2>
            {lateTotal > 0 && (
              <span className="font-display text-xl font-semibold">
                {about && <span className="text-sm">about </span>}
                {formatPeso(lateTotal)}
              </span>
            )}
          </div>
          <div className="rounded-2xl bg-card px-4 py-1.5">{rows(late)}</div>
        </section>
      )}
      <NextDays>
        <div className="rounded-2xl bg-card px-4 py-1.5">
          {dueSoon.length ? (
            rows(dueSoon)
          ) : (
            <p className="py-3 text-sm text-muted">
              {hasScheduled || late.length > 0 ? (
                "Nothing coming in or going out in the next 7 days."
              ) : (
                <>
                  Nothing scheduled yet.{" "}
                  <Link href="/plan/scheduled" className="font-extrabold text-sea-dark underline">
                    Add bills, payroll and other income
                  </Link>
                </>
              )}
            </p>
          )}
        </div>
      </NextDays>
    </>
  );
}

async function Wallets() {
  const { accounts } = await loadPlan();
  const wallets = accounts.filter((a) => isSpendable(a.type));
  const owed = roundCents(
    accounts.filter((a) => isDebt(a.type)).reduce((sum, a) => sum + Math.max(0, -a.balance), 0),
  );
  return (
    <div className="flex flex-col rounded-2xl bg-card px-4 py-1.5">
      {wallets.length ? (
        wallets.map((a) => (
          <div
            key={a.id}
            className="flex items-center justify-between gap-3 border-b border-line-soft py-2.5 last:border-0"
          >
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-bold">{a.name}</span>
              <span className="text-footnote text-muted">
                {accountTypeLabel(a.type)}
                {a.purpose !== "spending" && ` · ${purposeLabel(a.purpose)}`}
              </span>
            </span>
            <span
              className={`font-display text-lg font-semibold ${a.balance < 0 ? "text-coral-text" : ""}`}
            >
              {formatBalance(a)}
            </span>
          </div>
        ))
      ) : (
        <p className="py-3 text-sm text-muted">
          No wallets yet.{" "}
          <Link href="/money" className="font-extrabold text-sea-dark underline">
            Add one
          </Link>
        </p>
      )}
      {owed > 0 && (
        <Link href="/money" className="flex items-center justify-between gap-3 py-2.5 text-ink">
          <span className="flex flex-col">
            <span className="font-bold">You owe</span>
            <span className="text-footnote text-muted">BNPL and loans</span>
          </span>
          <span className="font-display text-lg font-semibold text-coral-text">
            {formatPeso(owed)}
          </span>
        </Link>
      )}
    </div>
  );
}

async function Forecast() {
  const { today, plan, day } = await loadDay();
  const { accounts, payday, items, student, nextAllowance } = plan;
  if (!accounts.length) return null;
  // The plan's balance: spending its daily amount, with BNPL caps held.
  const forecastDays = day.plan.days.slice(0, 30);
  const forecastLow = lowestBetween(forecastDays, today, addDays(today, 30))!;
  // Student mode: the next allowance stands in for payday.
  const nextPayday = student
    ? nextAllowance
    : payday
      ? nextUnreceivedPayday(payday, items, today)
      : null;
  const paydays = student
    ? nextAllowance
      ? [nextAllowance]
      : []
    : items.filter((i) => i.kind === "payday").map((i) => i.dueOn);
  return (
    <Link
      href="/plan"
      className="flex flex-col gap-2.5 rounded-2xl bg-card px-4 py-3.5 text-ink hover:ring-2 hover:ring-sea-tint"
    >
      <span className="flex items-baseline justify-between">
        <span className="font-display text-xl font-semibold">Next 30 days</span>
        <span className="text-sm font-extrabold text-sea">Forecast ›</span>
      </span>
      <ForecastChart
        days={forecastDays}
        low={forecastLow}
        floor={day.plan.floor}
        paydays={paydays}
        height={64}
        label={`Projected balance for the next 30 days. Lowest ${formatPeso(forecastLow.balance)} on ${formatShortDay(forecastLow.date, today)}.`}
      />
      <span className="text-sm">
        Lowest:{" "}
        <strong className={forecastLow.balance < day.plan.floor ? "text-coral-text" : ""}>
          {formatPeso(forecastLow.balance)} on {formatShortDay(forecastLow.date, today)}
        </strong>
        {nextPayday &&
          forecastLow.date === addDays(nextPayday, -1) &&
          (student ? ", the day before allowance" : ", the day before payday")}
      </span>
    </Link>
  );
}

async function TodayList() {
  const [today, todays, { accounts }] = await Promise.all([loadToday(), loadTodays(), loadPlan()]);
  const activity = await withoutArchived(todays);
  const billTags = await getBillTags(activity, accounts, today);
  return (
    <div className="rounded-2xl bg-card px-4 py-1.5">
      {activity.length ? (
        <TransactionList
          transactions={activity}
          accounts={accounts}
          today={today}
          grouped={false}
          billTags={billTags}
        />
      ) : (
        <p className="py-3 text-sm text-muted">
          Nothing logged today. Tap <strong className="text-ink">+</strong> to add an expense.
        </p>
      )}
    </div>
  );
}

/**
 * Goals & budgets: running spending goals (Insights), then budgets for this
 * budget period (payday to payday), on every screen size. Peso wallets only, as Insights counts goals.
 */
async function GoalsBudgetsCard() {
  const today = await loadToday();
  // Budgets run payday to payday (budget-plan.ts).
  const [budgets, saved, period, { accounts }] = await Promise.all([
    getBudgets(),
    getGoals(),
    getBudgetPeriod(today),
    loadPlan(),
  ]);
  const goals = saved === "missing" ? [] : saved.filter((g) => g.endsOn >= today);
  if (!goals.length && !budgets.length) return null;
  const span = period.byPayday ? "pay period" : "kinsenas";
  const earliest = goals.reduce((min, g) => (g.startsOn < min ? g.startsOn : min), period.start);
  const [custom, kinsenas, older] = await Promise.all([
    getUserCategories(),
    getTransactions({ from: period.start, to: period.end }),
    earliest < period.start
      ? getTransactions({ from: earliest, to: addDays(period.start, -1) })
      : [],
  ]);
  const thisKinsenas = pesoWalletsOnly(kinsenas, accounts);
  const rows = goalRows({
    goals,
    budgets,
    goalTxns: [
      ...pesoWalletsOnly(older, accounts),
      ...thisKinsenas.filter((t) => t.occurredOn <= today),
    ],
    kinsenasTxns: thisKinsenas,
    today,
  });
  const BAR = { sea: "bg-sea-mark", sun: "bg-sun", coral: "bg-coral-mark" } as const;
  return (
    <section
      aria-labelledby="goals-budgets-heading"
      className="flex flex-col gap-3 rounded-2xl bg-card px-4 py-3.5 text-ink"
    >
      <span className="flex items-baseline justify-between">
        <h2 id="goals-budgets-heading" className="font-display text-xl font-semibold">
          {goals.length ? (budgets.length ? "Goals & budgets" : "Goals") : "Budgets"}
        </h2>
        <Link
          href={goals.length ? "/insights#goals" : "/plan/budgets"}
          className="tap text-sm font-extrabold text-sea"
        >
          {goals.length ? "Insights ›" : `This ${span} ›`}
        </Link>
      </span>
      {rows.map((r) => {
        const name =
          r.kind === "goal"
            ? categoryLabel("expense", r.category, r.sub, custom)
            : `${categoryInfo("expense", r.category, custom).label} budget`;
        const when =
          r.daysLeft === null
            ? `this ${span}`
            : `${r.daysLeft} ${r.daysLeft === 1 ? "day" : "days"}`;
        return (
          <Link
            key={`${r.kind}-${r.id}`}
            href={r.kind === "goal" ? "/insights#goals" : "/plan/budgets"}
            className="-mx-2 flex flex-col gap-1 rounded-xl px-2 py-1 hover:bg-sea-tint"
          >
            <span className="flex justify-between gap-3 text-sm">
              <span className="truncate font-bold">{name}</span>
              <span
                className={`shrink-0 ${r.tone === "coral" ? "font-bold text-coral-text" : "text-muted"}`}
              >
                {formatPeso(r.spent)} of {formatPeso(r.limit)}
              </span>
            </span>
            <span
              role="img"
              aria-label={`${formatPeso(r.spent)} of ${formatPeso(r.limit)}, ${when}`}
              className="h-2 overflow-hidden rounded-full bg-line-soft"
            >
              <span
                className={`block h-full rounded-full ${BAR[r.tone]}`}
                style={{ width: `${Math.min(100, (r.spent / r.limit) * 100)}%` }}
              />
            </span>
            <span className="text-footnote text-muted">{when}</span>
          </Link>
        );
      })}
    </section>
  );
}

function DueRow({
  item,
  accounts,
  today,
}: {
  item: ForecastItem;
  accounts: Account[];
  today: string;
}) {
  const paid = Boolean(item.transactionId);
  const late = isLate(item, today);
  const wallet = accounts.find((a) => a.id === item.accountId);
  const incoming = item.flow === "in";
  const meta = [
    itemLabel(item),
    late
      ? dueText(item.dueOn, today)
      : item.dueOn < today && !paid
        ? `Expected ${formatShortDay(item.dueOn, today)}`
        : formatRelativeDay(item.dueOn, today),
    // A credit line's bill is paid from whichever wallet you pick.
    wallet && !item.billIds && `${incoming ? "to" : "from"} ${wallet.name}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <li className="flex items-center gap-3 border-b border-line-soft py-2.5 last:border-0">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`truncate font-bold ${paid ? "text-muted line-through" : ""}`}>
          {item.name}
        </span>
        <span className={`text-footnote ${late ? "font-bold text-coral-text" : "text-muted"}`}>
          {meta}
        </span>
        <SeeBillItems item={item} />
        {item.pay && !paid && (
          <details className="text-footnote text-muted">
            <summary className="w-fit cursor-pointer font-bold text-sea-dark">
              {payText(item.pay)}
            </summary>
            {item.pay.allowance && (
              <p className="mt-1 flex justify-between gap-3">
                <span>+ {item.pay.allowance.name}</span>
                <span>{formatPeso(item.pay.allowance.amount)}</span>
              </p>
            )}
            {/* Contributions first, right after gross pay; then tax, the rest and salary loans. */}
            {[
              item.pay.deductions.filter((d) => isContribution(d.kind)),
              item.pay.deductions.filter((d) => !isContribution(d.kind)),
            ].map(
              (group, g) =>
                group.length > 0 && (
                  <div key={g} className="mt-1 flex flex-col gap-0.5">
                    {g === 0 && <p className="font-extrabold">Contributions</p>}
                    <dl className="flex flex-col gap-0.5">
                      {group.map((d) => (
                        <div key={d.name} className="flex justify-between gap-3">
                          <dt>
                            {d.name}
                            {d.estimated && " · estimate"}
                          </dt>
                          <dd>{formatPeso(d.amount)}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ),
            )}
          </details>
        )}
      </span>
      <span
        className={`font-display text-lg font-semibold ${paid ? "text-muted line-through" : incoming ? "text-sea" : ""}`}
      >
        {item.estimate && !paid && (
          <>
            <span aria-hidden="true">~</span>
            <span className="sr-only">about </span>
          </>
        )}
        {item.amount === null ? "₱?" : `${incoming ? "+" : ""}${formatPeso(item.amount)}`}
      </span>
      <LogButton item={item} accounts={accounts} />
    </li>
  );
}

/**
 * Your dollars (a GoTyme USD Time Deposit) at today's rate, and how many
 * pesos more (or less) that is than the rate you got for them.
 */
async function DollarsCard() {
  const [today, { accounts }, rate] = await Promise.all([loadToday(), loadPlan(), getUsdRate()]);
  const wallets = accounts.filter((a) => isSpendable(a.type) && a.currency === "USD");
  if (!wallets.length) return null;
  const total = roundCents(wallets.reduce((sum, a) => sum + a.balance, 0));
  const worth = pesoTotal(wallets);
  const gain = roundCents(wallets.reduce((sum, a) => sum + fxGain(a), 0));
  const one = wallets.length === 1 ? wallets[0] : null;

  return (
    <section aria-labelledby="dollars-heading" className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between">
        <h2 id="dollars-heading" className="font-display text-xl font-semibold">
          US dollars
        </h2>
        <Link
          href={one ? `/money/${one.id}` : "/money"}
          className="tap text-sm font-extrabold text-sea"
        >
          {one ? `${one.name} ›` : "Money ›"}
        </Link>
      </div>
      <div className="flex flex-col gap-2 rounded-2xl bg-card px-4 py-3.5">
        {rate ? (
          <p className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span>
              US$1 ={" "}
              <strong className="font-display text-2xl font-semibold">
                {formatPeso(rate.rate)}
              </strong>
            </span>
            <span className="text-xs text-muted">
              {rate.asOf === today
                ? "today's rate"
                : `rate as of ${formatShortDay(rate.asOf, today)}`}{" "}
              ·{" "}
              <a
                href={rate.source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                {rate.source.name}
              </a>
            </span>
          </p>
        ) : (
          <p className="text-footnote text-muted">
            Couldn&apos;t get today&apos;s rate, so this uses the rate you set on your dollar
            wallet. It tries again in a few minutes.
          </p>
        )}
        <p className="text-sm">
          Your <strong>{formatMoney(total, "USD")}</strong> is worth ≈{" "}
          <strong className="font-display text-lg font-semibold">{formatPeso(worth)}</strong>
        </p>
        {rate && (
          <p
            className={`text-sm font-extrabold ${gain > 0 ? "text-sea-dark" : gain < 0 ? "text-coral-text" : "text-muted"}`}
          >
            {gain > 0 ? "▲ " : gain < 0 ? "▼ " : ""}
            {gain === 0 ? "No change" : `${gain > 0 ? "+" : "−"}${formatPeso(Math.abs(gain))}`}
            <span className="font-semibold text-muted">
              {one?.boughtAt
                ? ` from the ${formatPeso(one.boughtAt)} per $1 you got`
                : " from the rates you got"}
            </span>
          </p>
        )}
        {wallets.length > 1 && (
          <ul className="flex flex-col border-t border-line-soft pt-1.5 text-footnote">
            {wallets.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 py-1">
                <span className="truncate">{a.name}</span>
                <span className="text-muted">
                  {formatBalance(a)} ≈ {formatPeso(pesoValue(a))}
                  {fxGain(a) !== 0 &&
                    ` (${fxGain(a) > 0 ? "+" : "−"}${formatPeso(Math.abs(fxGain(a)))})`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function HeaderSkeleton() {
  return (
    <PageLoading className="flex flex-col gap-1.5">
      <Bone className="h-4 w-24" />
      <Bone className="h-8 w-52 rounded-lg lg:h-9" />
    </PageLoading>
  );
}

/** Shaped like SafeToSpendCard: the green card, its heading, and Pong's corner. */
function SafeToSpendSkeleton() {
  return (
    <section
      role="status"
      className="relative flex flex-col gap-1.5 overflow-hidden rounded-3xl bg-sea p-6 text-white lg:p-7"
    >
      <span className="sr-only">Loading safe to spend</span>
      <div
        aria-hidden="true"
        className="absolute -top-12 -right-10 h-40 w-40 rounded-full bg-sea-light"
      />
      <div aria-hidden="true" className="relative flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="text-sm font-bold text-sea-text">LEFT TODAY</span>
          <Bone className="bone-on-sea h-11 w-40 rounded-lg" />
          <Bone className="bone-on-sea h-4 w-44" />
        </div>
        <Bone className="bone-on-sea -mt-1 -mr-2 h-[84px] w-[84px] shrink-0 rounded-full" />
      </div>
      <Bone className="bone-on-sea relative mt-1 h-11 w-full rounded-[18px_6px_18px_18px]" />
    </section>
  );
}

/** Shaped like the Next 30 days card. */
function ForecastSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2.5 rounded-2xl bg-card px-4 py-3.5">
      <span className="flex items-baseline justify-between">
        <span className="font-display text-xl font-semibold">Next 30 days</span>
        <span className="text-sm font-extrabold text-sea">Forecast ›</span>
      </span>
      <Bone className="h-16 w-full rounded-lg" />
      <Bone className="h-4 w-56 max-w-full" />
    </div>
  );
}
