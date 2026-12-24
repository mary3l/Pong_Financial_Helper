"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { savePayMonth } from "@/app/payroll-actions";
import { undoPayday } from "@/app/plan-actions";
import { AddPaySheet } from "@/components/log-button";
import { PayMonthSheet } from "@/components/pay-month-sheet";
import type { Account, PayPrompt } from "@/lib/data";
import { formatFullDay, formatMonthName, formatShortDay } from "@/lib/dates";
import type { ForecastItem } from "@/lib/forecast";
import { formatPeso, roundCents } from "@/lib/money";
import { NOT_YET_COOKIE, notYetValue } from "@/lib/pay-prompt";

// What Home asks about your pay, first on the page: did it come in, is this
// month's right, and what landed once you've added it.

const CARD = "flex flex-col gap-3 rounded-3xl bg-card p-5";
const YES =
  "h-14 flex-1 rounded-2xl bg-sun px-4 text-lg font-extrabold text-ink disabled:opacity-60";
const NO =
  "h-14 flex-1 rounded-2xl border-2 border-line px-4 text-lg font-extrabold text-ink disabled:opacity-60";

/** "Payday · Friday, Feb 5. Did your pay come in?" */
export function DidPayComeIn({
  item,
  label,
  accounts,
  today,
}: {
  item: ForecastItem;
  /** "Week 1", "1st payday". */
  label: string;
  accounts: Account[];
  today: string;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [hidden, setHidden] = useState(false);

  function notYet() {
    document.cookie = `${NOT_YET_COOKIE}=${notYetValue(item.key, today)}; path=/; max-age=86400; samesite=lax`;
    setHidden(true);
    // Coming up lists it again.
    router.refresh();
  }

  if (hidden) return null;
  const named = label === "Payday" ? "" : `, ${label.toLowerCase()}`;
  return (
    <section aria-labelledby="pay-in-heading" className={CARD}>
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-bold text-sea-dark">
          Payday · {formatFullDay(item.dueOn)}
        </span>
        <h2 id="pay-in-heading" className="font-display text-2xl font-semibold">
          Did your pay come in?
        </h2>
      </div>
      {item.amount !== null && (
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-muted">
            {item.estimate || item.pay || named ? "Estimated" : "Amount"}
            {named}
          </span>
          <span className="font-display text-2xl font-semibold text-sea">
            {formatPeso(item.amount)}
          </span>
        </p>
      )}
      {accounts.length > 0 ? (
        <div className="flex gap-2.5">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setAdding(true)}
            className={YES}
          >
            Yes, add it
          </button>
          <button type="button" onClick={notYet} className={NO}>
            Not yet
          </button>
        </div>
      ) : (
        <Link
          href="/money"
          className="flex h-14 items-center justify-center rounded-2xl bg-sun text-lg font-extrabold text-ink"
        >
          Add an account first
        </Link>
      )}
      {adding && <AddPaySheet item={item} accounts={accounts} onClose={() => setAdding(false)} />}
    </section>
  );
}

/** "Your January pay. Anything different this month?" */
export function CheckPayMonth({
  month,
  paydays,
  today,
}: NonNullable<PayPrompt["month"]> & { today: string }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const total = roundCents(paydays.reduce((sum, p) => sum + p.amount, 0));

  function right() {
    setError(null);
    startTransition(async () => {
      const result = await savePayMonth(month, null);
      if (result.error) setError(result.error);
    });
  }

  return (
    <section aria-labelledby="pay-month-heading" className={CARD}>
      <div className="flex flex-col gap-0.5">
        <h2 id="pay-month-heading" className="font-display text-2xl font-semibold">
          Your {formatMonthName(month, today)} pay
        </h2>
        <span className="text-sm text-muted">
          {paydays.length} paydays · first one on {formatFullDay(paydays[0].date)}
        </span>
      </div>
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-muted">Estimated</span>
        <span className="font-display text-2xl font-semibold text-sea">{formatPeso(total)}</span>
      </p>
      <p className="font-bold">Anything different this month?</p>
      <div className="flex gap-2.5">
        <button type="button" onClick={right} disabled={pending} className={YES}>
          {pending ? "Saving…" : "No, it's right"}
        </button>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setEditing(true)}
          disabled={pending}
          className={NO}
        >
          Yes, change it
        </button>
      </div>
      <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
        {error}
      </p>
      {editing && (
        <PayMonthSheet
          month={month}
          paydays={paydays}
          today={today}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}

/** "✓ Pay received", with the balance now and an undo, for the rest of the day. */
export function PayReceived({
  receipt,
  next,
  accounts,
  today,
}: NonNullable<PayPrompt["received"]> & { accounts: Account[]; today: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const account = accounts.find((a) => a.id === receipt.accountId);

  function undo() {
    setError(null);
    startTransition(async () => {
      const result = await undoPayday(receipt.transactionId);
      if (result.error) setError(result.error);
    });
  }

  return (
    <section aria-labelledby="pay-received-heading" className={CARD}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="pay-received-heading" className="font-display text-xl font-semibold text-sea-dark">
          <span aria-hidden="true">✓ </span>Pay received
        </h2>
        <button
          type="button"
          onClick={undo}
          disabled={pending}
          className="h-11 rounded-full px-3 text-sm font-extrabold text-sea-dark hover:bg-mint disabled:opacity-60"
        >
          {pending ? "Undoing…" : "Undo"}
        </button>
      </div>
      <p className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-bold">{account?.name ?? "Your account"}</span>
          {account && <span className="text-sm text-muted">Now {formatPeso(account.balance)}</span>}
        </span>
        <span className="font-display text-2xl font-semibold text-sea">
          +{formatPeso(receipt.amount)}
        </span>
      </p>
      {next && (
        <p className="border-t border-line-soft pt-2.5 text-sm text-muted">
          Next: {formatShortDay(next.dueOn, today)}
          {next.amount !== null && `, about ${formatPeso(next.amount)}`}
        </p>
      )}
      <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
        {error}
      </p>
    </section>
  );
}
