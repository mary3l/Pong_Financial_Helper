"use client";

import { useState, useTransition } from "react";
import { savePayMonth } from "@/app/payroll-actions";
import { AmountInput } from "@/components/amount-input";
import { FIELD_CLASS } from "@/components/choice-chip";
import { FormDialog } from "@/components/form-dialog";
import type { MonthPayday } from "@/lib/data";
import { formatMonthName, formatShortDay } from "@/lib/dates";
import { formatPeso, parseAmount, roundCents } from "@/lib/money";

/**
 * "January only": what each week of the month pays, from your payslip.
 * Weeks that already came in stay as they are, a blank one has no pay, and
 * other months keep Pong's computation. Opened from Home and Estimated Pay.
 */
export function PayMonthSheet({
  month,
  paydays,
  today,
  typed = false,
  onClose,
}: {
  /** "2027-01" */
  month: string;
  paydays: MonthPayday[];
  today: string;
  /** You typed this month's amounts before: offers Pong's computation back. */
  typed?: boolean;
  onClose: () => void;
}) {
  const [values, setValues] = useState(() =>
    paydays.map((p) => (p.amount > 0 ? String(p.amount) : "")),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const amounts = paydays.map((p, i) =>
    p.received ? p.amount : values[i].trim() ? parseAmount(values[i]) : 0,
  );
  const valid = amounts.every((a) => a >= 0);
  const total = roundCents(amounts.reduce((sum, a) => sum + a, 0));

  function run(next: number[] | null) {
    setError(null);
    startTransition(async () => {
      const result = await savePayMonth(month, next);
      if (result.error) setError(result.error);
      else onClose();
    });
  }

  return (
    <FormDialog title={`${formatMonthName(month, today)} only`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return setError("Check the amounts. Leave a week blank if there's no pay.");
          run(amounts);
        }}
        className="flex flex-col gap-4"
      >
        <p className="text-sm text-muted">Copy the amounts from your payslip.</p>
        <ul className="flex flex-col gap-2.5 rounded-2xl bg-card p-4">
          {paydays.map((p, i) => (
            <li key={p.date} className="flex min-h-12 items-center justify-between gap-3">
              <label
                htmlFor={p.received ? undefined : `pay-month-${p.date}`}
                className="flex min-w-0 flex-col"
              >
                <span className="font-bold">{p.label}</span>
                <span className="text-footnote text-muted">{formatShortDay(p.date, today)}</span>
              </label>
              {p.received ? (
                <span className="flex flex-col items-end">
                  <span className="font-bold">{formatPeso(p.amount)}</span>
                  <span className="text-footnote font-bold text-sea-dark">✓ Received</span>
                </span>
              ) : (
                <div className="relative w-40 shrink-0">
                  <span
                    aria-hidden="true"
                    className="absolute top-1/2 left-4 -translate-y-1/2 font-bold text-muted"
                  >
                    ₱
                  </span>
                  <AmountInput
                    id={`pay-month-${p.date}`}
                    label={`${p.label}, ${formatShortDay(p.date, today)}`}
                    value={values[i]}
                    onChange={(v) => {
                      setError(null);
                      setValues((vs) => vs.map((x, j) => (j === i ? v : x)));
                    }}
                    placeholder="No pay"
                    className={`${FIELD_CLASS} w-full pl-8 text-right`}
                  />
                </div>
              )}
            </li>
          ))}
          <li className="flex items-baseline justify-between gap-3 border-t-2 border-line-soft pt-2.5">
            <span className="font-extrabold">Total</span>
            <span className="font-display text-xl font-semibold">
              {valid ? formatPeso(total) : "Check the amounts"}
            </span>
          </li>
        </ul>
        <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
          {error}
        </p>
        <button
          type="submit"
          disabled={pending}
          className="h-14 rounded-2xl bg-sun text-lg font-extrabold text-ink disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save"}
        </button>
        {typed && (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(null)}
            className="h-11 font-extrabold text-sea-dark disabled:opacity-60"
          >
            Back to Pong&apos;s computation
          </button>
        )}
      </form>
    </FormDialog>
  );
}
