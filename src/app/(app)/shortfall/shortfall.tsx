import { connection } from "next/server";
import { Bone, CardSkeleton, PageLoading } from "@/components/skeleton";
import { getCapLines, getInstallmentPlans, getPayPrompt, getPlanInputs } from "@/lib/data";
import { today as getToday } from "@/lib/dates";
import { nextUnreceivedPayday } from "@/lib/forecast";
import { asLineBills } from "@/lib/line-bills";
import { isSpendable, pesoTotal } from "@/lib/money";
import { PLAN_DAYS } from "@/lib/payment-plan";
import { dueDate } from "@/lib/people";
import { findShortfall, pautangToAsk, shortfallFixes } from "@/lib/shortfall";
import { isSavingsWallet } from "@/lib/wallet-interest";
import { FixIt } from "./fix-it";

/**
 * Fix it: how much you're short for the bills ahead, by when, and up to three
 * ways out, each tried on your forecast. Loads the plan; render it inside
 * <Suspense>. Picking one refreshes this, so it then shows what's still short.
 */
export async function Shortfall({ mode }: { mode: "modal" | "page" }) {
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const [plan, plans, waiting] = await Promise.all([
    getPlanInputs(today, PLAN_DAYS),
    getInstallmentPlans(),
    getPayPrompt(today),
  ]);
  const { accounts, inWallets: start, items, rules, people, payday, student, nextAllowance } = plan;
  const lines = await getCapLines(accounts, today);
  const shortfall = findShortfall({
    start,
    // A card's bill by its name, not one purchase on it.
    items: asLineBills(items, accounts),
    today,
    rules,
  });
  const fixes = shortfall
    ? shortfallFixes({
        shortfall,
        start,
        items,
        today,
        rules,
        lines,
        lineNames: accounts.filter((a) => a.type === "credit_line").map((a) => a.name),
        pautang: pautangToAsk(
          people.map((p) => ({ id: p.id, name: p.name, balance: p.balance, dueOn: dueDate(p) })),
          plans,
        ),
        canSkip: plan.savingSkips !== "missing",
      })
    : [];
  return (
    <FixIt
      mode={mode}
      today={today}
      shortfall={shortfall}
      fixes={fixes}
      waiting={waiting?.item ?? null}
      accounts={accounts}
      // A payday with no amount counts as ₱0, so the shortfall may not be real.
      payKnown={student || items.some((i) => i.kind === "payday" && i.amount)}
      hasPayday={Boolean(payday)}
      nextPayday={
        student ? nextAllowance : payday ? nextUnreceivedPayday(payday, items, today) : null
      }
      student={student}
      // Pesos you could move today: not dollars, and not investments.
      savings={pesoTotal(
        accounts.filter(
          (a) =>
            !a.archived &&
            isSpendable(a.type) &&
            isSavingsWallet(a) &&
            a.currency !== "USD" &&
            a.purpose !== "investment" &&
            a.balance > 0,
        ),
      )}
    />
  );
}

export function ShortfallSkeleton({ mode }: { mode: "modal" | "page" }) {
  return (
    <PageLoading className={`flex flex-col gap-4 ${mode === "modal" ? "p-5 lg:p-7" : ""}`}>
      <Bone className="h-8 w-64 max-w-full" />
      <CardSkeleton />
      <CardSkeleton />
    </PageLoading>
  );
}
