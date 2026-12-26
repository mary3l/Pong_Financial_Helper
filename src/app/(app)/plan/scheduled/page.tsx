import { connection } from "next/server";
import { Suspense } from "react";
import { getScheduled, getUserCategories } from "@/lib/data";
import { today as getToday } from "@/lib/dates";
import { BillsViews, PlanTabs } from "../plan-tabs";
import { ScheduledManager } from "./scheduled-manager";
import { Bone, PageLoading, RowsSkeleton } from "@/components/skeleton";

export const metadata = { title: "Manage bills & income · Pong Money" };

// Plan › Bills › Manage: recurring and planned income and expenses: payroll, allowance, rent,
// tuition, a 13th month pay. They feed the forecast as anticipated
// cashflows; "Add income" / "Pay" logs the real transaction when it
// happens.
export default function ScheduledPage({ searchParams }: PageProps<"/plan/scheduled">) {
  return (
    <div className="flex flex-col gap-4 lg:max-w-5xl">
      <h1 className="font-display text-3xl font-semibold">Plan</h1>
      <PlanTabs current="bills" />
      <BillsViews current="manage" />
      <Suspense>
        <JustAdded searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<ScheduledSkeleton />}>
        <Scheduled searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Scheduled({ searchParams }: Pick<PageProps<"/plan/scheduled">, "searchParams">) {
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const [{ edit }, { accounts, recurring, planned, items, payroll }, custom] = await Promise.all([
    searchParams,
    getScheduled(today),
    getUserCategories(),
  ]);
  return (
    <ScheduledManager
      accounts={accounts}
      recurring={recurring}
      planned={planned.filter((p) => p.dueOn >= today || !p.transactionId)}
      items={items}
      payroll={payroll}
      today={today}
      // Edit on Plan's rows: opens that item's form.
      startEditing={typeof edit === "string" ? edit : null}
      custom={custom}
    />
  );
}

/** After "Add as planned expense" in Can I afford this? (?added=3 for 3 installments). */
async function JustAdded({ searchParams }: Pick<PageProps<"/plan/scheduled">, "searchParams">) {
  const { added } = await searchParams;
  const count = Number(added);
  if (!Number.isInteger(count) || count < 1 || count > 24) return null;
  return (
    <p role="status" className="rounded-2xl bg-sea-tint px-4 py-3 text-sm leading-relaxed">
      <strong>Added to Money going out.</strong>{" "}
      {count > 1
        ? `It's ${count} payments below, one per month ("1 of ${count}" and so on). Tap one to change its amount or date, or to remove it.`
        : "Tap it below to change the amount, date or name, or to remove it."}
    </p>
  );
}

/** Shaped like Scheduled: money in and money out, side by side on wide screens. */
function ScheduledSkeleton() {
  return (
    <PageLoading className="flex flex-col gap-4 lg:grid lg:grid-cols-2">
      <div className="flex flex-col gap-2.5">
        <Bone className="h-6 w-32" />
        <RowsSkeleton rows={4} />
      </div>
      <div className="flex flex-col gap-2.5">
        <Bone className="h-6 w-32" />
        <RowsSkeleton rows={4} />
      </div>
    </PageLoading>
  );
}
