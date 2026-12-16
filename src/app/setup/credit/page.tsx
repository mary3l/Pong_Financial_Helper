import { connection } from "next/server";
import { Suspense } from "react";
import { getAccounts, getPayroll } from "@/lib/data";
import { today } from "@/lib/dates";
import { paysInPesos } from "@/lib/money";
import { isEmployee } from "@/lib/payroll";
import { SetupHeader } from "../setup-header";
import { DebtsStep } from "./debts-step";
import { FormSkeleton, PageLoading } from "@/components/skeleton";

export const metadata = { title: "What you owe · Pong Money" };

// Step 5 of setup: BNPL and credit lines (SPayLater, Atome, MariBank) and
// loans you're paying. Their bills are planned for before what's left this week.
export default function SetupCreditPage() {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <SetupHeader
        step={5}
        title="What you owe"
        message="Bills from these come out before what's left this week."
        mood="listen"
      />
      <Suspense
        fallback={
          <PageLoading>
            <FormSkeleton fields={3} className="rounded-3xl" />
          </PageLoading>
        }
      >
        <Debts />
      </Suspense>
    </div>
  );
}

async function Debts() {
  await connection();
  const [accounts, payroll] = await Promise.all([getAccounts(), getPayroll(today())]);
  return (
    <DebtsStep
      debts={accounts.filter((a) => a.type === "credit_line" || a.type === "loan")}
      wallets={accounts.filter((a) => paysInPesos(a))}
      today={today()}
      salaryOption={
        payroll !== null && payroll !== "missing" && isEmployee(payroll.settings.employment)
      }
    />
  );
}
