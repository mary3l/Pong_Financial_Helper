import { connection } from "next/server";
import { Suspense } from "react";
import { getStudentMode } from "@/lib/auth";
import { getAccounts } from "@/lib/data";
import { today } from "@/lib/dates";
import { SetupHeader } from "../setup-header";
import { PayStep } from "./pay-step";
import { FormSkeleton, PageLoading } from "@/components/skeleton";

export const metadata = { title: "Your pay · Pong Money" };

// Step 3 of setup, one question at a time: how you get money, how often, how
// it's set, your payday, the amount, PERA, and where it goes. Employees see
// what their office takes next, everyone else goes on to what they owe.
// Student: the next allowance, then what they owe.
export default function SetupPayPage() {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <SetupHeader
        step={3}
        title="Your pay"
        message="Answer a few questions and I'll estimate every payday."
        mood="listen"
      />
      <Suspense
        fallback={
          <PageLoading>
            <FormSkeleton fields={4} className="rounded-3xl" />
          </PageLoading>
        }
      >
        <Pay />
      </Suspense>
    </div>
  );
}

async function Pay() {
  await connection();
  // Back from a later step: the choice you made last.
  const [mode, accounts] = await Promise.all([getStudentMode(), getAccounts()]);
  return (
    <PayStep
      today={today()}
      next={{ employee: "/setup/deductions", other: "/setup/credit" }}
      student={mode}
      accounts={accounts}
    />
  );
}
