"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { payInstallments, undoInstallments } from "@/app/credit-actions";
import { settlePerson } from "@/app/people-actions";
import { logPlanned, logRecurring, undoPayday } from "@/app/plan-actions";
import { deleteTransaction } from "@/app/transaction-actions";
import { AmountInput } from "@/components/amount-input";
import { ChoiceChip, FIELD_CLASS } from "@/components/choice-chip";
import { CloseIcon } from "@/components/icons";
import { AddPaySheet } from "@/components/pay-sheet";
import { useScrollLock } from "@/components/scroll-lock";
import { showToast } from "@/components/toast";
import type { Account } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import {
  accountTypeLabel,
  formatPeso,
  parseAmount,
  paysInPesos,
  purposeLabel,
  roundCents,
} from "@/lib/money";

/** A payday's salary loan payments: logging it pays them from the pay. */
function salaryLoanIds(item: ForecastItem): string[] {
  if (item.kind !== "payday") return [];
  return (item.pay?.deductions ?? []).flatMap((d) => (d.loanPaymentId ? [d.loanPaymentId] : []));
}

/** Opens Add prefilled for an item, linked so saving logs that occurrence. */
export function prefillHref(item: ForecastItem): string {
  const query = new URLSearchParams({
    type: item.flow === "in" ? "income" : "expense",
    note: item.name,
  });
  if (item.amount) query.set("amount", String(item.amount));
  if (item.category) query.set("category", item.category);
  if (item.accountId) query.set("account", item.accountId);
  if (item.kind === "payday" || item.kind === "income" || item.kind === "bill") {
    query.set("link", `${item.id}|${item.scheduledOn ?? item.dueOn}`);
  }
  return `/add?${query}`;
}

/** Paid a credit line's bill, or one item on it: says so, with Undo for all of it. */
function billPaidToast(name: string, total: number, ids: string[], wallet?: string) {
  const what = ids.length > 1 ? `${name} bill` : name;
  showToast(
    `${what} paid · ${formatPeso(total)}`,
    [ids.length > 1 && `${ids.length} items`, wallet && `from ${wallet}`]
      .filter(Boolean)
      .join(" · "),
    {
      label: "Undo",
      run: async () => {
        const undone = await undoInstallments(ids);
        showToast(undone.error ?? `${what} is back to unpaid`);
      },
    },
  );
}

// "Pay" for money going out, "Add income" for money coming in ("Add
// pay" for a payday, which opens its own sheet). Either first asks
// which wallet (showing each one's balance before and after), then logs the
// real transaction; undo deletes it, which un-marks the item. An installment logs a transfer plus its fee; utang and
// pautang settle the whole balance (a transfer, never spending).
export function LogButton({
  item,
  accounts,
  label: labelAs,
  look = "pill",
}: {
  item: ForecastItem;
  accounts: Account[];
  /** The button's words instead, like "Pay only this". */
  label?: string;
  /** "pill" on a row. With the amount on it: "bill" beside a bill's total, "wide" across a sheet. */
  look?: "pill" | "bill" | "wide";
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const paid = Boolean(item.transactionId);
  const incoming = item.flow === "in";
  // A set-aside moves money into savings: picked from any wallet but that one.
  const setAside = item.setAsideTo !== undefined;
  const label =
    labelAs ??
    (item.kind === "payday" ? "Add pay" : incoming ? "Add income" : setAside ? "Set aside" : "Pay");
  const shown =
    look !== "pill" && item.amount !== null ? `${label} · ${formatPeso(item.amount)}` : label;
  // Scheduled items are in pesos, so dollar wallets aren't offered.
  const wallets = accounts.filter((a) => paysInPesos(a) && !a.archived && a.id !== item.setAsideTo);

  function run(walletId?: string, amount?: number) {
    setError(null);
    startTransition(async () => {
      const result = await (item.kind === "utang" || item.kind === "pautang"
        ? settlePerson(item.id, walletId)
        : item.kind === "installment"
          ? paid
            ? undoInstallments(item.billIds ?? [item.id])
            : payInstallments(item.billIds ?? [item.id], walletId)
          : paid
            ? item.kind === "payday"
              ? undoPayday(item.transactionId!)
              : deleteTransaction(item.transactionId!)
            : item.kind === "planned"
              ? logPlanned(item.id, walletId)
              : logRecurring(
                  item.id,
                  // A payday moved to another day is logged under its usual date.
                  item.scheduledOn ?? item.dueOn,
                  walletId,
                  amount ?? item.amount ?? undefined,
                  salaryLoanIds(item),
                ));
      if (result.error) setError(result.error);
      else {
        setPicking(false);
        // The bill leaves the list, and its undo with it.
        if (item.billIds && !paid)
          billPaidToast(
            item.name,
            item.amount ?? 0,
            item.billIds,
            accounts.find((a) => a.id === walletId)?.name,
          );
      }
    });
  }

  function click() {
    // Undo is one tap. With no wallet yet, the action says to add one.
    if (paid || !wallets.length) run();
    else {
      setError(null);
      setPicking(true);
    }
  }

  const shape = {
    pill: "h-11 min-w-[100px] rounded-full px-3 text-footnote",
    bill: "min-h-14 rounded-2xl px-4 text-lg",
    wide: "min-h-14 w-full rounded-2xl px-4 text-lg",
  }[look];
  const buttonClass = `flex items-center justify-center font-extrabold disabled:opacity-60 ${shape} ${
    paid
      ? "border-2 border-line bg-card text-ink"
      : incoming || look === "bill"
        ? "bg-sun text-ink"
        : "bg-sea text-white"
  }`;

  return (
    <div className={`flex shrink-0 flex-col gap-1 ${look === "wide" ? "" : "items-end"}`}>
      {item.amount === null && item.kind !== "payday" && !paid ? (
        // No amount saved: type it in Add.
        <Link href={prefillHref(item)} className={buttonClass}>
          {label}
        </Link>
      ) : (
        <button
          type="button"
          onClick={click}
          disabled={pending}
          aria-label={paid ? `Undo ${item.name}` : `${shown}: ${item.name}`}
          className={buttonClass}
        >
          {pending && !picking
            ? "Saving…"
            : paid
              ? `${incoming ? "Received" : setAside ? "Set aside" : "Paid"} · undo`
              : shown}
        </button>
      )}
      {paid && !pending && !item.billIds && (
        <Link
          href={`/activity/${item.transactionId}`}
          className="text-xs font-extrabold text-sea-dark underline"
        >
          Edit amount
        </Link>
      )}
      {!picking && (
        <p
          role="alert"
          className="max-w-40 text-right text-xs font-bold text-coral-text empty:hidden"
        >
          {error}
        </p>
      )}
      {picking && item.kind === "payday" && (
        <AddPaySheet item={item} accounts={accounts} onClose={() => setPicking(false)} />
      )}
      {picking && item.kind !== "payday" && item.amount !== null && (
        <WalletPicker
          item={item}
          amount={item.amount}
          wallets={wallets}
          label={label}
          pending={pending}
          error={error}
          onConfirm={run}
          onClose={() => {
            if (!pending) setPicking(false);
          }}
        />
      )}
    </div>
  );
}

/** Which wallet it's paid from (or lands in), with each one's balance now and after. */
function WalletPicker({
  item,
  amount: estimate,
  wallets,
  label,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  item: ForecastItem;
  amount: number;
  wallets: Account[];
  label: string;
  pending: boolean;
  error: string | null;
  onConfirm: (walletId: string, amount: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const incoming = item.flow === "in";
  // An estimate (a bill that varies): first asks whether it's right;
  // "No" opens the amount. Installments, utang and planned items log their
  // own amounts.
  const editable = item.estimate && (item.kind === "income" || item.kind === "bill");
  const [changing, setChanging] = useState(false);
  const [typed, setTyped] = useState(() => (estimate > 0 ? String(estimate) : ""));
  const parsed = editable && changing ? parseAmount(typed) : estimate;
  const valid = Number.isFinite(parsed) && parsed > 0;
  const amount = valid ? parsed : estimate;
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState(
    () => (wallets.find((w) => w.id === item.accountId) ?? wallets[0])?.id ?? "",
  );

  useScrollLock();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const heading = incoming
    ? "Where does it go?"
    : item.setAsideTo !== undefined
      ? "Move it from"
      : "Pay it from";

  return (
    <dialog
      ref={ref}
      aria-label={`${heading}: ${item.name}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-3xl bg-mint p-0 text-left text-ink backdrop:bg-scrim/50 lg:m-auto lg:max-w-[440px] lg:rounded-3xl lg:shadow-[0_24px_60px_rgba(18,48,42,0.35)]"
    >
      <form
        className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return setProblem("Enter an amount.");
          setProblem(null);
          onConfirm(chosen, amount);
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <h2 className="font-display text-xl font-semibold">{heading}</h2>
            <p className="truncate text-sm text-muted">
              {item.name}
              {item.billIds && item.billIds.length > 1 && ` · ${item.billIds.length} items`} ·{" "}
              <strong className={incoming ? "text-sea" : "text-ink"}>
                {incoming ? "+" : ""}
                {formatPeso(amount)}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-card"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {editable && (
          <div
            role="group"
            aria-labelledby={`log-estimate-${item.key}`}
            className="flex flex-col gap-2 rounded-2xl border-2 border-line px-4 py-3"
          >
            <p id={`log-estimate-${item.key}`} className="flex flex-col">
              <span className="font-bold">Is the estimate right?</span>
              <span className="text-footnote text-muted">
                {formatPeso(estimate)} is an estimate.
              </span>
            </p>
            <div className="flex gap-2">
              <ChoiceChip
                selected={!changing}
                onClick={() => {
                  setProblem(null);
                  setChanging(false);
                }}
              >
                Yes
              </ChoiceChip>
              <ChoiceChip
                selected={changing}
                onClick={() => {
                  setProblem(null);
                  setTyped(String(estimate));
                  setChanging(true);
                }}
              >
                No, change it
              </ChoiceChip>
            </div>
            {changing && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`log-amount-${item.key}`} className="text-sm font-bold">
                  {incoming ? "How much came in" : "How much you paid"}
                </label>
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className="absolute top-1/2 left-4 -translate-y-1/2 font-bold text-muted"
                  >
                    ₱
                  </span>
                  <AmountInput
                    id={`log-amount-${item.key}`}
                    value={typed}
                    onChange={(v) => {
                      setProblem(null);
                      setTyped(v);
                    }}
                    placeholder="0.00"
                    className={`${FIELD_CLASS} w-full pl-8 text-right`}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <fieldset className="flex min-h-0 flex-col overflow-y-auto rounded-2xl bg-card px-1.5 py-1.5">
          <legend className="sr-only">{heading}</legend>
          {wallets.map((w) => {
            const after = roundCents(incoming ? w.balance + amount : w.balance - amount);
            const short = !incoming && after < 0;
            const selected = w.id === chosen;
            return (
              <label
                key={w.id}
                className={`flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2.5 ${
                  selected ? "bg-sea-tint" : "hover:bg-line-soft"
                }`}
              >
                <input
                  type="radio"
                  name="wallet"
                  value={w.id}
                  checked={selected}
                  onChange={() => setChosen(w.id)}
                  className="h-5 w-5 shrink-0 accent-sea-mark"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-bold">{w.name}</span>
                  <span className="text-footnote text-muted">
                    {accountTypeLabel(w.type)}
                    {w.purpose !== "spending" && ` · ${purposeLabel(w.purpose)}`}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end">
                  <span
                    className={`font-display text-lg font-semibold ${w.balance < 0 ? "text-coral-text" : ""}`}
                  >
                    {formatPeso(w.balance)}
                  </span>
                  <span
                    className={`text-footnote ${short ? "font-bold text-coral-text" : "text-muted"}`}
                  >
                    {short ? "Not enough · " : "After: "}
                    {formatPeso(after)}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>

        <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
          {problem ?? error}
        </p>

        <button
          type="submit"
          disabled={pending}
          className={`h-14 shrink-0 rounded-2xl text-lg font-extrabold disabled:opacity-60 ${
            incoming ? "bg-sun text-ink" : "bg-sea text-white"
          }`}
        >
          {pending ? "Saving…" : `${label} · ${formatPeso(amount)}`}
        </button>
      </form>
    </dialog>
  );
}
