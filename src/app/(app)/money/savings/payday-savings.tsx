"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { removePaydaySaving, savePaydaySaving } from "@/app/saving-actions";
import { FIELD_CLASS } from "@/components/choice-chip";
import { FormDialog } from "@/components/form-dialog";
import type { Account } from "@/lib/data";
import { formatShortDay } from "@/lib/dates";
import { tidy } from "@/lib/insights";
import { interestPresetFor } from "@/lib/interest-presets";
import { accountTypeLabel, formatPeso, parseAmount } from "@/lib/money";
import { byEarnings, type PeriodBudget } from "@/lib/payday-saving";

// Pay yourself first: a set amount into a savings wallet on every payday.
// Safe to spend holds it back from the day your pay lands, and Coming up has
// Set aside on each payday to move it.

export type PaydaySaving = {
  id: string;
  toAccountId: string;
  accountId: string | null;
  amount: number;
};

const PAYOUT = { daily: "added daily", monthly: "added monthly", maturity: "at maturity" } as const;

/** What to suggest saving, and what it leaves to spend. */
type Guide = {
  /** Your next pay period; null with no payday after it. */
  budget: PeriodBudget | null;
  /** What you usually spend a day (the last 30 days). */
  usualPerDay: number;
  /** Savings wallets with a goal: what to save each payday to reach it, and the goal. */
  goals: Record<string, { perPayday: number; amount: number }>;
};

export function PaydaySavings({
  savings,
  into,
  from,
  perYear,
  nextPayday,
  payFrom,
  today,
  budget = null,
  usualPerDay = 0,
  goals = {},
}: Partial<Guide> & {
  savings: PaydaySaving[];
  /** Your peso savings wallets, to save into. */
  into: Account[];
  /** Your peso spending wallets, to save from. */
  from: Account[];
  /** Paydays a year; null with no payday set. */
  perYear: number | null;
  nextPayday: string | null;
  /** Where your pay lands: where a new saving comes from. */
  payFrom: string | null;
  today: string;
}) {
  const [editing, setEditing] = useState<PaydaySaving | "new" | null>(null);
  const name = (id: string | null) => [...into, ...from].find((a) => a.id === id)?.name;

  return (
    <section
      aria-labelledby="payday-savings-heading"
      className="flex flex-col gap-2 rounded-[20px] bg-card px-4 py-3.5"
    >
      <h3 id="payday-savings-heading" className="font-extrabold">
        Every payday
      </h3>
      {savings.map((s) => (
        <div key={s.id} className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[15px] font-bold">
              {formatPeso(s.amount)} → {name(s.toAccountId) ?? "a savings wallet"}
            </span>
            <span className="text-[13px] text-muted">
              {s.accountId && name(s.accountId) ? `from ${name(s.accountId)}` : "from any wallet"}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setEditing(s)}
            aria-label={`Edit ${formatPeso(s.amount)} to ${name(s.toAccountId)}`}
            className="h-10 rounded-full px-3 text-sm font-extrabold text-sea-dark hover:bg-mint"
          >
            Edit
          </button>
        </div>
      ))}
      {perYear === null ? (
        <Link href="/settings/payday" className="text-sm font-extrabold text-sea-dark">
          Set your payday first ›
        </Link>
      ) : !into.length ? (
        <p className="text-sm text-muted">No savings wallet yet · add one below</p>
      ) : (
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="flex h-11 items-center gap-2 self-start rounded-full px-1 font-extrabold text-sea-dark"
        >
          <span aria-hidden="true">+</span> Save every payday
        </button>
      )}
      {editing && perYear !== null && (
        <SavingForm
          saving={editing === "new" ? null : editing}
          taken={new Set(savings.filter((s) => s !== editing).map((s) => s.toAccountId))}
          into={into}
          from={from}
          perYear={perYear}
          nextPayday={nextPayday}
          payFrom={payFrom}
          today={today}
          guide={{ budget, usualPerDay, goals }}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function SavingForm({
  saving,
  taken,
  into,
  from,
  perYear,
  nextPayday,
  payFrom,
  today,
  guide,
  onClose,
}: {
  guide: Guide;
  saving: PaydaySaving | null;
  /** Wallets another payday saving goes into already. */
  taken: Set<string>;
  into: Account[];
  from: Account[];
  perYear: number;
  nextPayday: string | null;
  payFrom: string | null;
  today: string;
  onClose: () => void;
}) {
  const [amountText, setAmountText] = useState(saving ? String(saving.amount) : "");
  const amount = parseAmount(amountText);
  const options = byEarnings(
    into.filter((a) => !taken.has(a.id)),
    amount > 0 ? amount : 0,
    perYear,
  );
  const [toId, setToId] = useState(saving?.toAccountId ?? "");
  const [fromId, setFromId] = useState<string | null>(
    saving ? saving.accountId : from.some((a) => a.id === payFrom) ? payFrom : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, startTransition] = useTransition();
  const picked = options.find((o) => o.wallet.id === toId);

  // Suggestions: 10% and 20% of your next pay, and what the picked wallet's goal needs.
  const { budget, usualPerDay, goals } = guide;
  const pay = budget?.pay ?? null;
  const goal = goals[toId];
  const suggestions = [
    ...(pay ? [10, 20].map((p) => ({ label: `${p}%`, value: tidy((pay * p) / 100) })) : []),
    ...(goal ? [{ label: `For your ${formatPeso(goal.amount)} goal`, value: goal.perPayday }] : []),
  ];
  // What's left a day in your next pay period: pay − bills − other savings − this.
  const others = (budget?.savings ?? [])
    .filter((s) => s.id !== saving?.id)
    .reduce((sum, s) => sum + s.amount, 0);
  const perDay =
    budget && pay !== null
      ? Math.floor((pay - budget.bills - others - (amount > 0 ? amount : 0)) / budget.days)
      : null;
  const short = perDay !== null && (perDay <= 0 || perDay < usualPerDay);
  const period = budget
    ? `${formatShortDay(budget.from, today)}–${
        budget.from.slice(0, 7) === budget.to.slice(0, 7)
          ? Number(budget.to.slice(8))
          : formatShortDay(budget.to, today)
      }`
    : "";
  const about = picked ? interestPresetFor(picked.wallet.name)?.about : undefined;

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!(amount > 0)) return setError("Enter an amount above ₱0.");
    if (!toId) return setError("Pick where it goes.");
    setError(null);
    startTransition(async () => {
      const result = await savePaydaySaving(
        { toAccountId: toId, amount, accountId: fromId },
        saving?.id,
      );
      if (result.error) setError(result.error);
      else onClose();
    });
  }

  function remove() {
    if (!saving) return;
    if (!confirmRemove) return setConfirmRemove(true);
    startTransition(async () => {
      const result = await removePaydaySaving(saving.id);
      if (result.error) setError(result.error);
      else onClose();
    });
  }

  return (
    <FormDialog title="Save every payday" onClose={onClose}>
      <form onSubmit={save} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="saving-amount" className="text-sm font-bold">
            Amount
          </label>
          <input
            id="saving-amount"
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            inputMode="decimal"
            placeholder="₱0"
            className={`${FIELD_CLASS} sm:w-44`}
          />
          {suggestions.length > 0 && (
            <div role="group" aria-label="Suggested" className="flex flex-wrap gap-2 pt-1">
              {suggestions.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  aria-pressed={amount === s.value}
                  onClick={() => setAmountText(String(s.value))}
                  className={`h-9 rounded-full px-3 text-[13px] font-extrabold ${
                    amount === s.value ? "bg-sea text-white" : "bg-mint text-sea-dark"
                  }`}
                >
                  {s.label} · {formatPeso(s.value)}
                </button>
              ))}
            </div>
          )}
          {perDay !== null && (
            <p className={`text-[13px] ${short ? "font-bold text-coral-text" : "text-muted"}`}>
              {perDay > 0
                ? `Leaves ≈ ${formatPeso(perDay)} a day, ${period}`
                : `Leaves nothing to spend, ${period}`}
              {short && usualPerDay > 0 && ` · you usually spend ${formatPeso(usualPerDay)}`}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span id="saving-into" className="text-sm font-bold">
            Into
          </span>
          <div role="group" aria-labelledby="saving-into" className="flex flex-col gap-2">
            {options.map(({ wallet, perYear: earns }) => {
              const selected = wallet.id === toId;
              return (
                <button
                  key={wallet.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setToId(wallet.id)}
                  className={`flex flex-col gap-0.5 rounded-[16px] border-2 bg-card px-3.5 py-2.5 text-left ${
                    selected ? "border-sea" : "border-line"
                  }`}
                >
                  <span className="flex justify-between gap-2">
                    <span className="font-extrabold">{wallet.name}</span>
                    <span className="text-[13px] text-muted">{accountTypeLabel(wallet.type)}</span>
                  </span>
                  <span className="text-[13px] text-muted">
                    {wallet.interestRate
                      ? `${wallet.interestRate}% a year · ${PAYOUT[wallet.interestPayout]}`
                      : "No interest"}
                  </span>
                  {earns !== null && amount > 0 && (
                    <span className="text-[13px] font-bold text-sea-dark">
                      ≈ {formatPeso(earns)} a year on this saving
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {about && <p className="text-[13px] text-muted">{about}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <span id="saving-from" className="text-sm font-bold">
            From
          </span>
          <div role="group" aria-labelledby="saving-from" className="flex flex-wrap gap-2">
            {[{ id: null, name: "Any wallet" }, ...from].map((a) => (
              <button
                key={a.id ?? "any"}
                type="button"
                aria-pressed={fromId === a.id}
                onClick={() => setFromId(a.id)}
                className={`h-10 rounded-full px-3.5 text-sm font-extrabold ${
                  fromId === a.id ? "bg-sea text-white" : "bg-card ring-2 ring-line ring-inset"
                }`}
              >
                {a.name}
              </button>
            ))}
          </div>
        </div>

        <p className="text-[13px] text-muted">
          Every payday{nextPayday ? ` · next ${formatShortDay(nextPayday, today)}` : ""}
        </p>
        <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
          {error}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={pending}
            className="h-[52px] flex-[2] rounded-[18px] bg-sun font-extrabold text-ink disabled:opacity-60"
          >
            {pending ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="h-[52px] flex-1 rounded-[18px] border-2 border-line font-extrabold"
          >
            Cancel
          </button>
          {saving && (
            <button
              type="button"
              onClick={remove}
              onBlur={() => setConfirmRemove(false)}
              disabled={pending}
              className={`h-[52px] flex-1 rounded-[18px] font-extrabold ${
                confirmRemove ? "bg-coral text-white" : "text-coral-text"
              }`}
            >
              {confirmRemove ? "Tap again" : "Remove"}
            </button>
          )}
        </div>
      </form>
    </FormDialog>
  );
}
