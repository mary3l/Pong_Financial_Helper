"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { removePaydaySaving, savePaydaySaving, undoSkip } from "@/app/saving-actions";
import { FIELD_CLASS } from "@/components/choice-chip";
import { ConfirmButton } from "@/components/confirm-sheet";
import { FormDialog } from "@/components/form-dialog";
import { showToast } from "@/components/toast";
import type { Account } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { formatShortDay } from "@/lib/dates";
import { interestPresetFor } from "@/lib/interest-presets";
import { accountTypeLabel, formatPeso, parseAmount } from "@/lib/money";
import { byEarnings, dailyWithSaving, spareEachPayday } from "@/lib/payday-saving";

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

/**
 * What you really have, to work out what you can spare: the same plan Home's
 * Safe to spend uses.
 */
type Guide = {
  /** Spending money in your wallets now. */
  start: number;
  /** Everything scheduled ahead: paydays, bills, payments, your other savings. */
  items: ForecastItem[];
  /** Your paydays in the next couple of months: where a saving falls. */
  paydays: string[];
  /** What you usually spend a day (the last 30 days). */
  usualPerDay: number;
  /** Savings wallets with a goal: what to save each payday to reach it, and the goal. */
  goals: Record<string, { perPayday: number; amount: number }>;
};

export function PaydaySavings({
  savings,
  skips = [],
  into,
  from,
  perYear,
  nextPayday,
  payFrom,
  today,
  start = 0,
  items = [],
  paydays = [],
  usualPerDay = 0,
  goals = {},
}: Partial<Guide> & {
  savings: PaydaySaving[];
  /** Paydays one of them is skipped on, lately or ahead. */
  skips?: { savingId: string; dueOn: string }[];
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
      className="flex flex-col gap-2 rounded-2xl bg-card px-4 py-3.5"
    >
      <h3 id="payday-savings-heading" className="font-extrabold">
        Every payday
      </h3>
      {savings.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-x-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-bold">
              {formatPeso(s.amount)} → {name(s.toAccountId) ?? "a savings wallet"}
            </span>
            <span className="text-footnote text-muted">
              {s.accountId && name(s.accountId) ? `from ${name(s.accountId)}` : "from any wallet"}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setEditing(s)}
            aria-label={`Edit ${formatPeso(s.amount)} to ${name(s.toAccountId)}`}
            className="h-11 rounded-full px-3 text-sm font-extrabold text-sea-dark hover:bg-mint"
          >
            Edit
          </button>
          {skips
            .filter((k) => k.savingId === s.id)
            .map((k) => (
              <SkippedDay key={k.dueOn} {...k} day={formatShortDay(k.dueOn, today)} />
            ))}
        </div>
      ))}
      {perYear === null ? (
        <Link href="/settings/payday" className="tap text-sm font-extrabold text-sea-dark">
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
          guide={{ start, items, paydays, usualPerDay, goals }}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

/** A payday you skipped from Fix it: undo it and it's owed again. */
function SkippedDay({ savingId, dueOn, day }: { savingId: string; dueOn: string; day: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <span className="flex w-full items-center justify-between gap-3 text-footnote text-muted">
      Skipped {day}
      <button
        type="button"
        disabled={pending}
        aria-label={`Undo: save on ${day} again`}
        onClick={() =>
          startTransition(async () => {
            const { error } = await undoSkip(savingId, dueOn);
            showToast(error ?? `Saving on ${day} again`);
          })
        }
        className="h-11 rounded-full px-3 text-sm font-extrabold text-sea-dark hover:bg-mint disabled:opacity-60"
      >
        Undo
      </button>
    </span>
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
  const [pending, startTransition] = useTransition();
  const picked = options.find((o) => o.wallet.id === toId);

  // From what you really have: your wallets, everything due, your paydays.
  const { start, items, paydays, usualPerDay, goals } = guide;
  const plan = { start, items, today, paydays, savingId: saving?.id ?? null };
  // The most you can save each payday and still have what you usually spend a day.
  const spare = useMemo(
    () =>
      spareEachPayday({ start, items, today, paydays, usualPerDay, savingId: saving?.id ?? null }),
    [start, items, today, paydays, usualPerDay, saving?.id],
  );
  const now = useMemo(
    () =>
      dailyWithSaving({ start, items, today, paydays, amount: 0, savingId: saving?.id ?? null }),
    [start, items, today, paydays, saving?.id],
  );
  const daily = paydays.length
    ? dailyWithSaving({ ...plan, amount: amount > 0 ? amount : 0 })
    : null;
  const goal = goals[toId];
  const suggestions = [
    ...(spare > 0 ? [{ label: "You can spare", value: spare }] : []),
    ...(goal ? [{ label: `For your ${formatPeso(goal.amount)} goal`, value: goal.perPayday }] : []),
  ];
  const short = daily !== null && (daily.perDay <= 0 || daily.perDay < usualPerDay);
  const period = daily ? `from ${formatShortDay(daily.from, today)}` : "";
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
                  className={`h-11 rounded-full px-3 text-footnote font-extrabold ${
                    amount === s.value ? "bg-sea text-white" : "bg-mint text-sea-dark"
                  }`}
                >
                  {s.label} · {formatPeso(s.value)}
                </button>
              ))}
            </div>
          )}
          {goal && spare < goal.perPayday && (
            <p className="text-footnote text-muted">The goal needs more than you can spare.</p>
          )}
          {paydays.length > 0 && spare === 0 && (
            <p className="text-footnote font-bold text-coral-text">
              {now.short
                ? "Nothing to spare right now: your bills already take your spending money under ₱1,000."
                : `Nothing to spare right now: after payday your daily amount (${formatPeso(now.perDay)}) is already under what you usually spend (${formatPeso(usualPerDay)}).`}
            </p>
          )}
          {daily && amount > 0 && (
            <p className={`text-footnote ${short ? "font-bold text-coral-text" : "text-muted"}`}>
              {daily.perDay > 0
                ? `Leaves ≈ ${formatPeso(daily.perDay)} a day ${period}`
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
                  className={`flex flex-col gap-0.5 rounded-xl border-2 bg-card px-3.5 py-2.5 text-left ${
                    selected ? "border-sea-mark" : "border-line"
                  }`}
                >
                  <span className="flex justify-between gap-2">
                    <span className="font-extrabold">{wallet.name}</span>
                    <span className="text-footnote text-muted">
                      {accountTypeLabel(wallet.type)}
                    </span>
                  </span>
                  <span className="text-footnote text-muted">
                    {wallet.interestRate
                      ? `${wallet.interestRate}% a year · ${PAYOUT[wallet.interestPayout]}`
                      : "No interest"}
                  </span>
                  {earns !== null && amount > 0 && (
                    <span className="text-footnote font-bold text-sea-dark">
                      ≈ {formatPeso(earns)} a year on this saving
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {about && <p className="text-footnote text-muted">{about}</p>}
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
                className={`h-11 rounded-full px-3.5 text-sm font-extrabold ${
                  fromId === a.id ? "bg-sea text-white" : "bg-card ring-2 ring-line ring-inset"
                }`}
              >
                {a.name}
              </button>
            ))}
          </div>
        </div>

        <p className="text-footnote text-muted">
          Every payday{nextPayday ? ` · next ${formatShortDay(nextPayday, today)}` : ""}
        </p>
        <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
          {error}
        </p>
        <div className="flex flex-wrap gap-2">
          {saving && (
            <ConfirmButton
              title="Remove this payday saving?"
              message="It stops coming off your next paydays. Money you already saved stays."
              confirmLabel="Remove saving"
              onConfirm={remove}
              disabled={pending}
              className="min-h-14 flex-1 rounded-2xl bg-card px-4 font-extrabold text-coral-text disabled:opacity-60"
            >
              Remove
            </ConfirmButton>
          )}
          <button
            type="submit"
            disabled={pending}
            className="min-h-14 flex-[2] rounded-2xl bg-sun px-4 text-lg font-extrabold text-ink disabled:opacity-60"
          >
            {pending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
