import { connection } from "next/server";
import { Suspense } from "react";
import {
  formatBudgetPeriod,
  periodPool,
  suggestBudgets,
  suggestionWhy,
  usualPerPeriod,
  USUAL_DAYS,
} from "@/lib/budget-plan";
import { categoryInfo } from "@/lib/categories";
import {
  getAccounts,
  getBudgetPeriod,
  getBudgets,
  getCapLines,
  getCashSpent,
  getPlanInputs,
  getTransactions,
  getUserCategories,
} from "@/lib/data";
import {
  addDays,
  daysBetween,
  formatShortDay,
  monthContaining,
  today as getToday,
} from "@/lib/dates";
import { formatPeso, pesoWalletsOnly, roundCents } from "@/lib/money";
import { PLAN_DAYS, planSpend, planToday } from "@/lib/payment-plan";
import { BudgetsViews, PlanTabs, SegmentLinks } from "../plan-tabs";
import { BudgetManager, type BudgetRow } from "./budget-manager";
import { SuggestionCard } from "./suggestion-card";
import { Bone, CardSkeleton, PageLoading, RowsSkeleton } from "@/components/skeleton";

export const metadata = { title: "Budgets · Pong Money" };

// Design canvas 3.3: spending limits per category, per budget period: payday
// to payday, or the calendar kinsenas without a payday (budget-plan.ts). Pong
// suggests limits that fit what the plan lets you spend. Without a payday
// "This month" is two kinsenas, so every limit doubles.
export default function BudgetsPage({ searchParams }: PageProps<"/plan/budgets">) {
  return (
    <div className="flex flex-col gap-4 lg:max-w-3xl">
      <h1 className="font-display text-3xl font-semibold">Plan</h1>
      <PlanTabs current="budgets" />
      <BudgetsViews current="budgets" />
      <Suspense fallback={<BudgetsSkeleton />}>
        <Budgets searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Budgets({ searchParams }: Pick<PageProps<"/plan/budgets">, "searchParams">) {
  const params = await searchParams;
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const budgetPeriod = await getBudgetPeriod(today);
  const byPayday = budgetPeriod.byPayday;
  const view = !byPayday && params.view === "month" ? "month" : "kinsenas";
  const period = view === "month" ? monthContaining(today) : budgetPeriod;
  const times = view === "month" ? 2 : 1;

  const [budgets, transactions, custom, accounts, earlier, plan, todays] = await Promise.all([
    getBudgets(),
    getTransactions({ from: period.start, to: period.end }),
    getUserCategories(),
    getAccounts({ includeArchived: true }),
    getTransactions({
      from: addDays(budgetPeriod.start, -USUAL_DAYS),
      to: addDays(budgetPeriod.start, -1),
    }),
    getPlanInputs(today, PLAN_DAYS),
    getTransactions({ from: today, to: today }),
  ]);
  // Budgets are in pesos: dollar wallets are left out, not converted.
  const pesoTxns = pesoWalletsOnly(transactions, accounts);
  const spent = spentByCategory(pesoTxns);
  // The Add/Edit box's numbers are per budget period, even in the month view.
  const periodSpent =
    view === "month"
      ? spentByCategory(
          pesoTxns.filter(
            (t) => t.occurredOn >= budgetPeriod.start && t.occurredOn <= budgetPeriod.end,
          ),
        )
      : spent;
  const usual = usualPerPeriod(pesoWalletsOnly(earlier, accounts), budgetPeriod);
  const periodLabel = formatBudgetPeriod(budgetPeriod, today);

  // Pong's suggestion: what the plan lets you spend this period, split by
  // what you usually spend. Day-to-day spending already done in the period
  // counts toward it, as the plan started after it.
  const inPeriod = view === "month" ? [] : transactions;
  const [cash, spentBefore, lines] = await Promise.all([
    getCashSpent(todays, plan.accounts),
    getCashSpent(
      inPeriod.filter((t) => t.occurredOn < today),
      plan.accounts,
    ),
    getCapLines(plan.accounts, today),
  ]);
  const day = planToday({
    inWallets: plan.inWallets,
    cash,
    items: plan.items,
    today,
    lines,
    rules: plan.rules,
  });
  const suggestion =
    view === "month"
      ? null
      : suggestBudgets({
          pool: periodPool({
            spentBefore,
            planned: planSpend(day.plan, today, addDays(budgetPeriod.end, 1)),
          }),
          usual,
          budgets,
        });
  const label = (key: string) => categoryInfo("expense", key, custom).label;
  // Nothing to show when you already have exactly these budgets.
  const changes =
    suggestion &&
    suggestion.lines.some(
      (l) => budgets.find((b) => b.category === l.category)?.amount !== l.amount,
    );

  const rows: BudgetRow[] = budgets.map((b) => ({
    id: b.id,
    category: b.category,
    perPeriod: b.amount,
    limit: roundCents(b.amount * times),
    spent: spent.get(b.category) ?? 0,
  }));
  const budgeted = roundCents(rows.reduce((sum, r) => sum + r.limit, 0));
  const used = roundCents(rows.reduce((sum, r) => sum + r.spent, 0));
  const left = roundCents(budgeted - used);
  const daysToGo = daysBetween(today, period.end) + 1;
  const unbudgeted = [...spent].filter(([key]) => !budgets.some((b) => b.category === key));

  return (
    <>
      {!byPayday && (
        <SegmentLinks
          label="Budget period"
          options={[
            { href: "/plan/budgets", label: "This kinsenas", current: view === "kinsenas" },
            { href: "/plan/budgets?view=month", label: "This month", current: view === "month" },
          ]}
        />
      )}

      {suggestion && changes && (
        <SuggestionCard
          periodStart={budgetPeriod.start}
          periodLabel={periodLabel}
          suggestion={suggestion}
          labels={Object.fromEntries(suggestion.lines.map((l) => [l.category, label(l.category)]))}
          why={suggestionWhy(suggestion, label, formatShortDay(budgetPeriod.end, today))}
        />
      )}

      {rows.length > 0 && (
        <section className="flex flex-col gap-1.5 rounded-3xl bg-sea p-6 text-white">
          <h2 className="text-sm font-bold text-sea-text uppercase">
            {formatBudgetPeriod(period, today)}
            {byPayday && " · payday to payday"}
          </h2>
          <p className="font-display text-4xl leading-tight font-semibold">
            {left >= 0 ? `${formatPeso(left)} left` : `Over by ${formatPeso(-left)}`}
          </p>
          <p className="text-sm text-sea-text">
            of {formatPeso(budgeted)} budgeted ·{" "}
            {daysToGo === 1 ? "last day" : `${daysToGo} days to go`}
          </p>
          <div
            role="progressbar"
            aria-label="Budget used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, Math.round((used / budgeted) * 100))}
            className="mt-2 h-2.5 overflow-hidden rounded-full bg-sea-deep"
          >
            <div
              className={`h-full rounded-full ${left < 0 ? "bg-coral-mark" : "bg-sun"}`}
              style={{ width: `${Math.min(100, (used / budgeted) * 100)}%` }}
            />
          </div>
        </section>
      )}

      <BudgetManager
        rows={rows}
        view={view}
        byPayday={byPayday}
        custom={custom}
        hints={{
          periodLabel,
          usual: Object.fromEntries(usual),
          spent: Object.fromEntries(periodSpent),
        }}
      />

      {unbudgeted.length > 0 && (
        <p className="text-sm text-muted">
          <strong className="text-ink">No budget:</strong>{" "}
          {unbudgeted
            .map(
              ([key, amount]) =>
                `${categoryInfo("expense", key, custom).label} ${formatPeso(amount)}`,
            )
            .join(" · ")}
        </p>
      )}
    </>
  );
}

/** Expenses by category, adjustments left out. */
function spentByCategory(txns: { type: string; category: string | null; amount: number }[]) {
  const out = new Map<string, number>();
  for (const t of txns) {
    if (t.type !== "expense" || t.category === "adjustment") continue;
    const key = t.category ?? "other";
    out.set(key, roundCents((out.get(key) ?? 0) + t.amount));
  }
  return out;
}

/** Shaped like Budgets: the period line, the summary card, the list of budgets. */
function BudgetsSkeleton() {
  return (
    <PageLoading>
      <Bone className="h-12 w-full rounded-xl" />
      <CardSkeleton className="rounded-3xl" />
      <RowsSkeleton rows={4} />
    </PageLoading>
  );
}
