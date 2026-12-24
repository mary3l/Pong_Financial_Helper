import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AllowanceForm } from "@/components/allowance-form";
import { StudentSwitch } from "@/components/student-switch";
import { getStudentMode } from "@/lib/auth";
import { today as getToday } from "@/lib/dates";
import { FormSkeleton, PageLoading } from "@/components/skeleton";

export const metadata = { title: "Next allowance · Pong Money" };

// Student mode: set, change or clear the day you expect your next allowance.
// Opened from Home's Safe to spend card and Settings.
export default function AllowancePage() {
  return (
    <div className="flex flex-col gap-4 lg:max-w-xl">
      <Link href="/settings" className="flex h-11 w-fit items-center font-extrabold text-sea-dark">
        ‹ Settings
      </Link>
      <h1 className="font-display text-3xl font-semibold">Next allowance</h1>
      <Suspense
        fallback={
          <PageLoading>
            <FormSkeleton fields={2} className="rounded-3xl" />
          </PageLoading>
        }
      >
        <Allowance />
      </Suspense>
    </div>
  );
}

async function Allowance() {
  // Read the clock only at request time (Cache Components).
  await connection();
  const mode = await getStudentMode();
  if (!mode.student) {
    return (
      <div className="rounded-3xl bg-card px-4 py-1">
        <StudentSwitch on={false} />
      </div>
    );
  }
  return <AllowanceForm saved={mode.nextAllowanceOn} today={getToday()} />;
}
