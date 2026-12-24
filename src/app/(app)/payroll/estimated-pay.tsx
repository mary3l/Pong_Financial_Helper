"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { undoPayday } from "@/app/plan-actions";
import { FormDialog } from "@/components/form-dialog";
import { ChevronIcon } from "@/components/icons";
import { AddPaySheet } from "@/components/log-button";
import { PayMonthSheet } from "@/components/pay-month-sheet";
import type { Account, PaydayRow } from "@/lib/data";
import { formatShortDay } from "@/lib/dates";
import type { ForecastItem } from "@/lib/forecast";
import { formatPeso, roundCents } from "@/lib/money";
import type { PaySummary } from "@/lib/payroll";

/**
 * Estimated Pay: how Pong gets this month's pay, then each payday of the
 * month (paid by the day: the week), what came in and what's still to come.
 */
export function EstimatedPay({
  title,
  previous,
  next,
  rows,
  summary,
  allowanceName,
  month,
  typed,
  note,
  accounts,
  today,
}: {
  /** "January", or "Jan 4 – 10" when you're paid by the day. */
  title: string;
  /** Links to the month (or week) before and after. */
  previous: string;
  next: string;
  rows: PaydayRow[];
  /** Null: nothing to work out (your pay changes each time, or you typed the month). */
  summary: PaySummary | null;
  /** "PERA", or "Allowance". */
  allowanceName: string;
  /** Paid by the week from a monthly salary: the month you can edit. Null: no Edit. */
  month: string | null;
  /** You typed this month's amounts. */
  typed: boolean;
  /** Said under the list, like where the guess comes from. */
  note: string | null;
  accounts: Account[];
  today: string;
}) {
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState<ForecastItem | null>(null);
  const [opened, setOpened] = useState<PaydayRow | null>(null);
  const known = rows.filter((r) => r.amount !== null);
  const total = roundCents(known.reduce((sum, r) => sum + r.amount!, 0));

  return (
    <div className="flex flex-col gap-4">
      {summary && <HowItsWorkedOut summary={summary} allowanceName={allowanceName} />}

      <section
        aria-labelledby="paydays-heading"
        className="flex flex-col gap-1 rounded-2xl bg-card px-4 pt-2 pb-3 sm:px-5"
      >
        <div className="flex items-center justify-between gap-2">
          <nav aria-label="Paydays" className="-ml-2.5 flex items-center">
            <PageLink href={previous} direction="left" />
            <h2
              id="paydays-heading"
              className="min-w-24 text-center font-display text-xl font-semibold"
            >
              {title}
            </h2>
            <PageLink href={next} direction="right" />
          </nav>
          {month && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setEditing(true)}
              className="-mr-3 h-11 rounded-full px-3 font-extrabold text-sea-dark hover:bg-mint"
            >
              Edit
            </button>
          )}
        </div>
        {rows.length > 0 ? (
          <ul className="flex flex-col">
            {rows.map((r) => (
              <Row
                key={r.date}
                row={r}
                today={today}
                onAdd={accounts.length ? () => setAdding(r.item) : null}
                onOpen={() => setOpened(r)}
              />
            ))}
          </ul>
        ) : (
          <p className="py-3 text-sm text-muted">No paydays.</p>
        )}
        {known.length > 1 && (
          <p className="flex items-baseline justify-between gap-3 border-t-2 border-line-soft pt-2.5">
            <span className="font-extrabold">Total</span>
            <span className="font-display text-2xl font-semibold text-sea">
              {formatPeso(total)}
            </span>
          </p>
        )}
        {note && <p className="pt-1 text-footnote text-muted">{note}</p>}
      </section>

      {editing && month && (
        <PayMonthSheet
          month={month}
          paydays={rows.map((r) => ({
            date: r.date,
            label: r.label,
            amount: r.amount ?? 0,
            ...(r.receipt ? { received: true } : {}),
          }))}
          today={today}
          typed={typed}
          onClose={() => setEditing(false)}
        />
      )}
      {adding && <AddPaySheet item={adding} accounts={accounts} onClose={() => setAdding(null)} />}
      {opened?.receipt && (
        <ReceivedSheet
          row={opened}
          account={accounts.find((a) => a.id === opened.receipt!.accountId)}
          today={today}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

function PageLink({ href, direction }: { href: string; direction: "left" | "right" }) {
  return (
    <Link
      href={href}
      replace
      scroll={false}
      aria-label={direction === "left" ? "Previous paydays" : "Next paydays"}
      className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-mint"
    >
      <ChevronIcon direction={direction} size={20} />
    </Link>
  );
}

function Row({
  row,
  today,
  onAdd,
  onOpen,
}: {
  row: PaydayRow;
  today: string;
  /** Null without a wallet to put it in. */
  onAdd: (() => void) | null;
  onOpen: () => void;
}) {
  const { item, receipt, label } = row;
  const words = (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex flex-wrap items-center gap-x-2">
        <span className="font-bold">{label}</span>
        {receipt ? (
          <span className="rounded-full bg-sea-tint px-2 py-0.5 text-xs font-extrabold text-sea-dark">
            ✓ Received
          </span>
        ) : (
          row.dueOn === today && (
            <span className="rounded-full bg-sun-tint px-2 py-0.5 text-xs font-extrabold text-ink">
              Today
            </span>
          )
        )}
      </span>
      <span className="text-footnote text-muted">
        {formatShortDay(row.dueOn, today)}
        {row.allowance && ` · with ${row.allowance}`}
      </span>
    </span>
  );
  const amount = (
    <span
      className={`shrink-0 font-display text-lg font-semibold ${receipt ? "text-sea" : row.amount === null ? "text-muted" : ""}`}
    >
      {item === null && !receipt ? "No pay" : row.amount === null ? "₱?" : formatPeso(row.amount)}
    </span>
  );
  return (
    <li className="border-b border-line-soft last:border-0">
      {receipt ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={onOpen}
          className="flex min-h-14 w-full items-center gap-3 py-2 text-left"
        >
          {words}
          {amount}
          <ChevronIcon size={18} className="text-muted" />
        </button>
      ) : (
        <div className="flex min-h-14 items-center gap-3 py-2">
          {words}
          {amount}
          {row.canAdd && onAdd && (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`Add pay: ${label}, ${formatShortDay(row.dueOn, today)}`}
              onClick={onAdd}
              className="h-11 shrink-0 rounded-full bg-sun px-4 text-sm font-extrabold text-ink"
            >
              Add
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** Salary − taken from your pay ÷ paydays + PERA, or days × your daily rate. */
function HowItsWorkedOut({
  summary: s,
  allowanceName,
}: {
  summary: PaySummary;
  allowanceName: string;
}) {
  const days = `${s.days} ${s.days === 1 ? "day" : "days"}`;
  const lines: [string, number][] = [
    s.salary !== null
      ? ["Salary", s.salary]
      : [s.dailyRate !== null ? `${days} × ${formatPeso(s.dailyRate)}` : days, s.base],
  ];
  if (s.missed > 0) lines.push(["− Absences and lates", s.missed]);
  if (s.extra > 0) lines.push(["+ Overtime and extra days", s.extra]);
  if (s.taken > 0) lines.push(["− Taken from your pay", s.taken]);
  if (s.each !== null) lines.push([`÷ ${s.paydays} paydays`, s.each]);
  if (s.allowance > 0)
    lines.push([`+ ${allowanceName}${s.paydays > 1 ? " on the 1st payday" : ""}`, s.allowance]);
  return (
    <dl
      aria-label="How it's worked out"
      className="flex flex-col gap-1.5 rounded-2xl bg-sea-tint px-4 py-3 text-sm sm:px-5"
    >
      {lines.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3">
          <dt>{label}</dt>
          <dd className="font-bold">{formatPeso(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A payday that came in: where it went, change the amount, or undo. */
function ReceivedSheet({
  row,
  account,
  today,
  onClose,
}: {
  row: PaydayRow;
  account: Account | undefined;
  today: string;
  onClose: () => void;
}) {
  const receipt = row.receipt!;
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function undo() {
    setError(null);
    startTransition(async () => {
      const result = await undoPayday(receipt.transactionId);
      if (result.error) setError(result.error);
      else onClose();
    });
  }

  return (
    <FormDialog title={row.label} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4">
          <span className="flex min-w-0 flex-col">
            <span className="font-bold">
              ✓ Received {formatShortDay(receipt.occurredOn, today)}
            </span>
            <span className="truncate text-sm text-muted">{account?.name ?? "Your account"}</span>
          </span>
          <span className="font-display text-xl font-semibold text-sea">
            +{formatPeso(receipt.amount)}
          </span>
        </p>
        <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
          {error}
        </p>
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={undo}
            disabled={pending}
            className="h-14 flex-1 rounded-2xl border-2 border-line bg-card text-lg font-extrabold disabled:opacity-60"
          >
            {pending ? "Undoing…" : "Undo"}
          </button>
          <Link
            href={`/activity/${receipt.transactionId}`}
            className="flex h-14 flex-1 items-center justify-center rounded-2xl bg-sun text-lg font-extrabold text-ink"
          >
            Edit
          </Link>
        </div>
      </div>
    </FormDialog>
  );
}
