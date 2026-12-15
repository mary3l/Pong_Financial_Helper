import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getStudentMode } from "@/lib/auth";
import { getAccounts, getPayroll, getRecurringItems } from "@/lib/data";
import { today as getToday } from "@/lib/dates";
import { coversText, cutoffRuleOf } from "@/lib/payroll";
import { SetupHeader } from "../setup-header";
import { PaydayForm } from "./payday-form";
import { FormSkeleton, PageLoading } from "@/components/skeleton";

export const metadata = { title: "Payday and bills · Pong Money" };

// Step 6 of setup: regular bills, and payday if Your pay was skipped (never
// for a student: their next allowance was step 3). Editing it later is Settings › Payday & bills
// (/settings/payday); old ?from=settings links go there.
export default function SetupPaydayPage({ searchParams }: PageProps<"/setup/payday">) {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <Suspense
        fallback={
          <PageLoading>
            <FormSkeleton fields={4} className="rounded-3xl" />
          </PageLoading>
        }
      >
        <Payday searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Payday({ searchParams }: Pick<PageProps<"/setup/payday">, "searchParams">) {
  const { from } = await searchParams;
  if (from === "settings") redirect("/settings/payday");
  const [accounts, items, mode] = await Promise.all([
    getAccounts(),
    getRecurringItems(),
    getStudentMode(),
  ]);
  const payroll = await getPayroll(getToday());

  return (
    <>
      <SetupHeader
        step={6}
        title={
          mode.student || (payroll && payroll !== "missing")
            ? "Regular bills"
            : "Payday and regular bills"
        }
        message="These tell me how long your money has to last. You can change them anytime."
        mood="listen"
      />
      <PaydayForm
        accounts={accounts}
        payday={items.find((i) => i.kind === "payday") ?? null}
        bills={items.filter((i) => i.kind === "bill" && i.frequency === "monthly" && !i.payrollKey)}
        editing={false}
        student={mode.student}
        payroll={
          payroll && payroll !== "missing"
            ? { cutoffs: coversText(cutoffRuleOf(payroll.settings)) }
            : null
        }
      />
    </>
  );
}
