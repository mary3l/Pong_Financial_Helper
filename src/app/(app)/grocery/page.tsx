import { connection } from "next/server";
import { Suspense } from "react";
import {
  getAccounts,
  getBudgetPeriod,
  getBudgets,
  getGroceryList,
  getPriceMemory,
  getRecentBuys,
  getTransactions,
} from "@/lib/data";
import { today as getToday } from "@/lib/dates";
import { usualBuys } from "@/lib/grocery-list";
import { paysInPesos, roundCents } from "@/lib/money";
import { GroceryMode } from "./grocery-mode";
import { GrocerySkeleton } from "@/components/skeleton";

export const metadata = { title: "Grocery mode · Pong Money" };

// Design canvas 6.1–6.3: plan a list at home (0034), start a trip with a
// budget, scan as you shop, then check out with the receipt total as ONE
// Groceries expense. Groceries left is for this budget period (payday to payday).
export default function GroceryPage() {
  return (
    <div className="flex flex-col gap-4 lg:max-w-xl">
      <Suspense fallback={<GrocerySkeleton />}>
        <Grocery />
      </Suspense>
    </div>
  );
}

async function Grocery() {
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const period = await getBudgetPeriod(today);
  const [accounts, budgets, spent, { memory, stores }, list, bought] = await Promise.all([
    getAccounts(),
    getBudgets(),
    getTransactions({ from: period.start, to: period.end, search: "groceries" }),
    getPriceMemory(),
    getGroceryList(),
    getRecentBuys(),
  ]);
  const budget = budgets.find((b) => b.category === "groceries");
  const used = roundCents(
    spent
      .filter((t) => t.type === "expense" && t.category === "groceries")
      .reduce((sum, t) => sum + t.amount, 0),
  );

  return (
    <GroceryMode
      wallets={accounts.filter((a) => paysInPesos(a) || a.type === "credit_line")}
      groceriesLeft={budget ? Math.max(0, roundCents(budget.amount - used)) : null}
      groceriesBudget={budget?.amount ?? null}
      memory={memory}
      stores={stores}
      today={today}
      list={list}
      usual={list === "missing" ? [] : usualBuys(bought, list)}
    />
  );
}
