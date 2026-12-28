import { connection } from "next/server";
import { Suspense } from "react";
import {
  getAccounts,
  getLastInterest,
  getPlanInputs,
  getRecurringItems,
  getTransactions,
} from "@/lib/data";
import { addDays, today as getToday } from "@/lib/dates";
import { getUsdRate } from "@/lib/fx";
import { formatPeso, isSpendable, pesoTotal, pesoWalletsOnly, roundCents } from "@/lib/money";
import { isSpending } from "@/lib/insights";
import { SPARE_DAYS, goalPerPayday, paydaysPerYear } from "@/lib/payday-saving";
import { occurrences } from "@/lib/schedule";
import { MoneyTabs } from "../money-tabs";
import { WalletManager } from "../wallet-manager";
import { isSavingsWallet, walletInterest } from "@/lib/wallet-interest";
import { PaydaySavings } from "./payday-savings";
import { Bone, CardSkeleton, RowsSkeleton, TwoColumnSkeleton } from "@/components/skeleton";

export const metadata = { title: "Savings · Money · Pong Money" };

// Money set aside, apart from spending wallets: savings, emergency fund,
// investments and dollar time deposits, with their interest and goals.
export default function SavingsPage() {
  return (
    <div className="flex flex-col gap-4 lg:max-w-6xl">
      <h1 className="font-display text-3xl font-semibold">Money</h1>
      <MoneyTabs current="savings" />
      <Suspense
        fallback={
          <TwoColumnSkeleton
            main={
              <>
                <Bone className="h-4 w-48" />
                <RowsSkeleton rows={3} />
              </>
            }
            side={<CardSkeleton />}
          />
        }
      >
        <Savings />
      </Suspense>
    </div>
  );
}

async function Savings() {
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const [accounts, lastInterest, usdRate, recurring, plan, lately] = await Promise.all([
    getAccounts(),
    getLastInterest(),
    getUsdRate(),
    getRecurringItems(),
    // The next two paydays and what's due between them, for what to save.
    getPlanInputs(today, 70),
    getTransactions({ from: addDays(today, -29), to: today }),
  ]);
  const saved = accounts.filter((a) => !a.archived && isSpendable(a.type) && isSavingsWallet(a));
  const { accrued, perMonth } = walletInterest(saved, lastInterest, today);
  // Dollars count at the rate set on each wallet.
  const total = pesoTotal(saved);
  // Pay yourself first: saved on every payday, in pesos, from a spending wallet.
  const payday = recurring.find((r) => r.kind === "payday");
  const spending = accounts.filter(
    (a) => !a.archived && isSpendable(a.type) && !isSavingsWallet(a) && a.currency !== "USD",
  );
  // Where a payday saving falls in the plan "you can spare" is worked out from.
  const paydays = payday ? occurrences(payday, today, addDays(today, SPARE_DAYS)) : [];
  // What you usually spend a day: the last 30 days from peso wallets, as Insights counts it.
  const usualPerDay = roundCents(
    pesoWalletsOnly(lately, accounts)
      .filter(isSpending)
      .reduce((sum, t) => sum + t.amount, 0) / 30,
  );
  const into = saved.filter((a) => a.currency !== "USD");
  // Each savings wallet's goal, split over the paydays until its date.
  const goals = Object.fromEntries(
    into.flatMap((a) => {
      const per =
        payday && a.goalDate
          ? goalPerPayday(a, occurrences(payday, today, addDays(a.goalDate, 1)).length, today)
          : null;
      return per ? [[a.id, { perPayday: per, amount: a.goalAmount! }]] : [];
    }),
  );

  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
      <section aria-labelledby="savings-heading" className="flex flex-col gap-2">
        <h2 id="savings-heading" className="text-footnote font-extrabold text-muted">
          SAVINGS · {formatPeso(total)}
          {perMonth > 0 && ` · earning ≈ ${formatPeso(perMonth)}/mo in interest`}
        </h2>
        {/* Student mode: no payday to save on. What's saved stays, hidden. */}
        {!plan.student && (
          <PaydaySavings
            savings={recurring
              .filter((r) => r.kind === "saving" && r.toAccountId && r.amount)
              .map((r) => ({
                id: r.id,
                toAccountId: r.toAccountId!,
                accountId: r.accountId,
                amount: r.amount!,
              }))}
            // One payday left out from Fix it (0036), to undo here.
            skips={
              plan.savingSkips === "missing"
                ? []
                : plan.savingSkips.map((s) => ({ savingId: s.recurringItemId, dueOn: s.dueOn }))
            }
            into={into}
            start={plan.inWallets}
            items={plan.items}
            paydays={paydays}
            usualPerDay={usualPerDay}
            goals={goals}
            from={spending}
            perYear={payday ? paydaysPerYear(payday) : null}
            nextPayday={payday ? (occurrences(payday, today, addDays(today, 40))[0] ?? null) : null}
            payFrom={payday?.accountId ?? null}
            today={today}
          />
        )}
        <WalletManager
          accounts={saved}
          accrued={accrued}
          today={today}
          usdRate={usdRate?.rate ?? null}
          purposes={["savings", "emergency", "investment"]}
        />
      </section>
      <aside
        aria-label="About savings"
        className="flex flex-col gap-2 rounded-2xl bg-card p-4 text-sm leading-relaxed"
      >
        <h2 className="font-display text-xl font-semibold">Set aside, not spent</h2>
        <p className="text-muted">
          Savings, your emergency fund, investments and dollar deposits count in Net worth, but not
          in You have or Safe to spend, so you won&apos;t plan to spend them.
        </p>
        <p className="text-muted">
          Give one a goal, like a GoTyme GoalSave, and Pong works out what to put in each day, week
          or month. Moving money here from a spending wallet is a transfer, never spending.
        </p>
      </aside>
    </div>
  );
}
