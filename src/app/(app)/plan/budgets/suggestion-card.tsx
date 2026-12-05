"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { applySuggestedBudgets } from "@/app/plan-actions";
import { AmountInput } from "@/components/amount-input";
import { FIELD_CLASS } from "@/components/choice-chip";
import { Pong } from "@/components/pong";
import type { Suggestion } from "@/lib/budget-plan";
import { formatPeso, parseAmount } from "@/lib/money";

// Plan › Budgets: Pong's suggested limits for this pay period. Nothing is
// saved until Use these. Dismiss hides it on this phone until the next period.

const DISMISSED = "pong:budget-suggestion-dismissed";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED);
  } catch {
    return null;
  }
}

export function SuggestionCard({
  periodStart,
  periodLabel,
  suggestion,
  labels,
  why,
}: {
  /** The period's first day: Dismiss lasts until a new one starts. */
  periodStart: string;
  /** "Dec 15 – 29" */
  periodLabel: string;
  suggestion: Suggestion;
  /** Each line's category name. */
  labels: Record<string, string>;
  why: string;
}) {
  const dismissedFor = useSyncExternalStore(subscribe, readDismissed, () => null);
  const [hidden, setHidden] = useState(false);
  const [editing, setEditing] = useState(false);
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(suggestion.lines.map((l) => [l.category, String(l.amount)])),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (hidden || dismissedFor === periodStart) return null;

  const values = suggestion.lines.map((l) => ({
    category: l.category,
    amount: editing ? parseAmount(amounts[l.category] ?? "") : l.amount,
  }));
  const total = values.reduce((sum, v) => sum + (v.amount > 0 ? v.amount : 0), 0);
  const overPool = total > suggestion.pool;

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISSED, periodStart);
    } catch {
      // Private mode: it just comes back on the next visit.
    }
    setHidden(true);
  }

  function apply() {
    const lines = values.filter((v) => v.amount > 0);
    if (!lines.length) {
      setError("Enter at least one amount above ₱0.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await applySuggestedBudgets(lines);
      if (result.error) setError(result.error);
      else setHidden(true);
    });
  }

  return (
    <section
      aria-labelledby="budget-suggestion-heading"
      className="flex flex-col gap-3 rounded-[20px] bg-card p-5"
    >
      <div className="flex items-start gap-3">
        <Pong mood="happy" size={56} decorative />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs font-bold text-muted uppercase">
            {periodLabel} · payday to payday
          </span>
          <h2 id="budget-suggestion-heading" className="font-display text-xl font-semibold">
            Pong&apos;s suggestion {formatPeso(total)}
          </h2>
          <p className="text-sm text-muted">{why}</p>
        </div>
      </div>

      <ul className="flex flex-col">
        {suggestion.lines.map((l) => (
          <li
            key={l.category}
            className="flex items-center gap-3 border-b border-line-soft py-2 last:border-0"
          >
            <span className="min-w-0 flex-1 truncate font-bold">{labels[l.category]}</span>
            <span className="text-[13px] text-muted">
              {l.cut > 0 ? `−${l.cut}%` : l.usual === null ? "kept" : "usual"}
            </span>
            {editing ? (
              <span className="relative w-32">
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 left-3 -translate-y-1/2 font-bold text-muted"
                >
                  ₱
                </span>
                <AmountInput
                  id={`suggested-${l.category}`}
                  aria-label={`${labels[l.category]} budget`}
                  value={amounts[l.category] ?? ""}
                  onChange={(v) => setAmounts((a) => ({ ...a, [l.category]: v }))}
                  placeholder="0.00"
                  className={`${FIELD_CLASS} w-full pl-7 text-right`}
                />
              </span>
            ) : (
              <span className="w-24 text-right font-bold">{formatPeso(l.amount)}</span>
            )}
          </li>
        ))}
      </ul>

      {suggestion.spare > 0 && !editing && (
        <p className="text-sm text-muted">
          {formatPeso(suggestion.spare)} unplanned: keep it as a buffer or save it.
        </p>
      )}
      {editing && overPool && (
        <p className="text-sm font-bold text-sun-text">
          That&apos;s {formatPeso(total - suggestion.pool)} more than your plan has for this period.
        </p>
      )}
      <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
        {error}
      </p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={apply}
          disabled={pending}
          className="h-11 rounded-[14px] bg-sun px-5 font-extrabold text-ink disabled:opacity-60"
        >
          {pending ? "Saving…" : editing ? "Save these" : "Use these"}
        </button>
        {!editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="h-11 rounded-[14px] px-4 font-extrabold text-sea-dark hover:bg-mint"
          >
            Edit
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          className="ml-auto h-11 rounded-[14px] px-4 font-extrabold text-muted hover:bg-line-soft"
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}
