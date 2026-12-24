"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { logRecurring, undoPayday } from "@/app/plan-actions";
import { AmountInput } from "@/components/amount-input";
import { FIELD_CLASS } from "@/components/choice-chip";
import { CloseIcon } from "@/components/icons";
import { showToast } from "@/components/toast";
import type { Account } from "@/lib/data";
import { formatFullDay, today } from "@/lib/dates";
import type { ForecastItem, PayBreakdown } from "@/lib/forecast";
import {
  accountTypeLabel,
  formatPeso,
  parseAmount,
  paysInPesos,
  purposeLabel,
  roundCents,
} from "@/lib/money";
import { rememberNotYet } from "@/lib/pay-prompt";
import { isContribution } from "@/lib/payroll";

/**
 * Adds one payday: how much came in (the estimate, to write over), what was
 * taken when your office takes contributions, and the account it went to.
 * Opened from Home ("Did your pay come in?"), Coming up and Estimated Pay.
 */
export function AddPaySheet({
  item,
  accounts,
  title = "Add your pay",
  label,
  onClose,
  onNotYet,
}: {
  item: ForecastItem;
  accounts: Account[];
  title?: string;
  /** Which payday of the month: "Week 1". */
  label?: string;
  onClose: () => void;
  /** Home: closing it is "Not yet" too. */
  onNotYet?: () => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const wallets = accounts.filter((a) => paysInPesos(a) && !a.archived);
  const usual = wallets.find((w) => w.id === item.accountId);
  const [chosen, setChosen] = useState((usual ?? wallets[0])?.id ?? "");
  // More than one and none is the usual: pick it yourself.
  const [picking, setPicking] = useState(!usual && wallets.length > 1);

  const estimate = item.amount ?? 0;
  const breakdown = item.pay ?? null;
  const [lines, setLines] = useState(() => payTexts(breakdown));
  // Every deduction starts ticked: taken this payday.
  const [taken, setTaken] = useState(() => breakdown?.deductions.map(() => true) ?? []);
  const [showLines, setShowLines] = useState(false);
  const [linesChanged, setLinesChanged] = useState(false);
  const net = breakdown ? netOf(lines, taken) : estimate;
  // What you wrote in the box. Null: it follows the estimate and the lines.
  const [written, setWritten] = useState<string | null>(null);
  const box = written ?? (net > 0 ? String(net) : "");
  const amount = parseAmount(box);
  const valid = Number.isFinite(amount) && amount > 0;
  // A line you changed doesn't add up. (No estimate to start with isn't that: write what came in.)
  const linesBroken = linesChanged && written === null && !(net > 0);
  const wallet = wallets.find((w) => w.id === chosen);
  const after = (w: Account) => formatPeso(roundCents(w.balance + (valid ? amount : 0)));

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Not the box: on a phone that would open the keyboard over it.
    headingRef.current?.focus();
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
    };
  }, []);

  function close() {
    if (!pending) (onNotYet ?? onClose)();
  }

  function add() {
    if (!valid) return setError("Enter how much came in.");
    setError(null);
    // The salary loans ticked: paid from the pay as it lands.
    const loanIds =
      breakdown?.deductions.flatMap((d, i) =>
        taken[i] && d.loanPaymentId ? [d.loanPaymentId] : [],
      ) ?? [];
    startTransition(async () => {
      // A payday moved to another day is logged under its usual date.
      const dueOn = item.scheduledOn ?? item.dueOn;
      const result = await logRecurring(item.id, dueOn, chosen, amount, loanIds);
      if (result.error) return setError(result.error);
      onClose();
      const { transactionId } = result;
      // Added a moment ago in another tab: that one stays, and only it.
      if (!transactionId) return showToast("This payday was already added");
      showToast(`${formatPeso(amount)} added`, wallet && `to ${wallet.name}`, {
        label: "Undo",
        run: () => undo(item.key, transactionId),
      });
    });
  }

  const word = item.estimate || breakdown ? "estimate" : "usual amount";
  const named = label?.startsWith("Week")
    ? ` for ${label.toLowerCase()}`
    : label?.endsWith(" payday")
      ? ` for the ${label}`
      : "";
  const hint =
    estimate <= 0 || !(net > 0)
      ? null
      : valid && amount !== estimate
        ? `The ${word}${named} was ${formatPeso(estimate)}.`
        : `The ${word}${named}. Tap to write your own.`;

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-3xl bg-mint p-0 text-left text-ink backdrop:bg-scrim/50 lg:m-auto lg:max-w-[440px] lg:rounded-3xl lg:shadow-[0_24px_60px_rgba(18,48,42,0.35)]"
    >
      <form
        className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <p className="text-sm font-bold text-sea-dark">
              {item.name} · {formatFullDay(item.dueOn)}
            </p>
            <h2
              id={`${id}-title`}
              ref={headingRef}
              tabIndex={-1}
              className="font-display text-2xl font-semibold outline-none"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            disabled={pending}
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-card"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="flex shrink-0 flex-col gap-1.5">
          <label htmlFor={`${id}-amount`} className="font-bold">
            How much came in?
          </label>
          <div className="relative">
            <span
              aria-hidden="true"
              className="absolute top-1/2 left-4 -translate-y-1/2 font-display text-2xl font-semibold text-muted"
            >
              ₱
            </span>
            <AmountInput
              id={`${id}-amount`}
              value={box}
              onChange={(v) => {
                setError(null);
                setWritten(v);
              }}
              placeholder="0.00"
              className="h-16 w-full rounded-2xl border-2 border-line bg-card px-10 text-center font-display text-3xl font-semibold outline-none focus:border-sea-mark"
            />
          </div>
          {hint && <p className="text-footnote text-muted">{hint}</p>}
        </div>

        {breakdown && (
          <div className="flex shrink-0 flex-col gap-2 rounded-2xl bg-card px-4 py-2">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <span className="font-bold">What was taken</span>
                <span className="text-footnote text-muted">
                  {takenText(lines, taken, breakdown)}
                </span>
              </span>
              <button
                type="button"
                aria-expanded={showLines}
                aria-label={showLines ? "Close what was taken" : "Edit what was taken"}
                onClick={() => setShowLines((v) => !v)}
                className={ROW_BUTTON}
              >
                {showLines ? "Close" : "Edit"}
              </button>
            </div>
            {showLines && (
              <div className="border-t border-line-soft py-2">
                <PayLines
                  id={item.key}
                  breakdown={breakdown}
                  texts={lines}
                  taken={taken}
                  onChange={(next) => {
                    setError(null);
                    setWritten(null);
                    setLinesChanged(true);
                    setLines(next);
                  }}
                  onTake={(i, on) => {
                    setError(null);
                    setWritten(null);
                    setLinesChanged(true);
                    setTaken((t) => t.map((x, j) => (j === i ? on : x)));
                  }}
                />
              </div>
            )}
          </div>
        )}

        {picking ? (
          <fieldset className="flex shrink-0 flex-col rounded-2xl bg-card px-1.5 py-1.5">
            <legend className="float-left px-2.5 pt-1.5 pb-1 font-bold">Where did it go?</legend>
            {wallets.map((w) => (
              <label
                key={w.id}
                className={`flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2.5 ${
                  w.id === chosen ? "bg-sea-tint" : "hover:bg-line-soft"
                }`}
              >
                <input
                  type="radio"
                  name="wallet"
                  value={w.id}
                  checked={w.id === chosen}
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
                  <span className="text-footnote text-muted">After: {after(w)}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          wallet && (
            <div className="flex min-h-15 shrink-0 items-center justify-between gap-3 rounded-2xl bg-card px-4 py-2">
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-bold">
                  <span className="sr-only">It went to </span>
                  {wallet.name}
                </span>
                <span className="text-footnote text-muted">After: {after(wallet)}</span>
              </span>
              {wallets.length > 1 && (
                <button
                  type="button"
                  aria-label="Change account"
                  onClick={() => setPicking(true)}
                  className={ROW_BUTTON}
                >
                  Change
                </button>
              )}
            </div>
          )
        )}

        <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
          {error}
        </p>

        <button
          type="submit"
          disabled={pending || linesBroken || !chosen}
          className="h-14 shrink-0 rounded-2xl bg-sun text-lg font-extrabold text-ink disabled:opacity-60"
        >
          {pending
            ? "Saving…"
            : linesBroken
              ? "Check the amounts"
              : valid
                ? `Add ${formatPeso(amount)}`
                : "Add"}
        </button>
        {onNotYet && (
          <button
            type="button"
            onClick={close}
            disabled={pending}
            className="h-11 shrink-0 text-lg font-extrabold text-sea-dark disabled:opacity-60"
          >
            Not yet
          </button>
        )}
      </form>
    </dialog>
  );
}

const ROW_BUTTON =
  "-mr-3 h-11 shrink-0 rounded-full px-3 text-sm font-extrabold text-sea-dark hover:bg-mint";

/** Undo from the message: the payday goes back to Coming up, and Home doesn't ask again today. */
async function undo(paydayKey: string, transactionId: string) {
  rememberNotYet(paydayKey, today());
  const result = await undoPayday(transactionId);
  showToast(result.error ?? "Your pay was taken back out");
}

/** "₱1,302.56 · with PERA ₱2,000" */
function takenText(texts: PayTexts, taken: boolean[], breakdown: PayBreakdown): string {
  const net = netOf(texts, taken);
  if (!Number.isFinite(net)) return "Check the amounts";
  const allowance = texts.allowance?.trim() ? parseAmount(texts.allowance) : 0;
  const total = roundCents(parseAmount(texts.gross) + allowance - net);
  return [
    formatPeso(total),
    breakdown.allowance && allowance > 0
      ? `with ${breakdown.allowance.name} ${formatPeso(allowance)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

type PayTexts = {
  gross: string;
  deductions: string[];
  /** PERA that comes with it. */
  allowance?: string;
  /** Anything else taken, just this payday. */
  extras?: { name: string; amount: string }[];
};

function payTexts(breakdown: PayBreakdown | null): PayTexts {
  return {
    gross: breakdown ? String(breakdown.gross) : "",
    deductions: breakdown ? breakdown.deductions.map((d) => String(d.amount)) : [],
    ...(breakdown?.allowance ? { allowance: String(breakdown.allowance.amount) } : {}),
  };
}

/**
 * Gross minus each deduction that's ticked (all of them without `taken`) and
 * anything else taken, plus the allowance, or NaN while an amount doesn't
 * parse. An unticked one isn't checked at all; a blank one is ₱0.
 */
export function netOf(texts: PayTexts, taken?: boolean[]): number {
  const gross = parseAmount(texts.gross);
  const counted = texts.deductions.filter((_, i) => taken?.[i] ?? true);
  const amountOf = (t: string) => (t.trim() ? parseAmount(t) : 0);
  const amounts = [...counted, ...(texts.extras ?? []).map((x) => x.amount)].map(amountOf);
  const allowance = amountOf(texts.allowance ?? "");
  if (!(gross > 0) || !(allowance >= 0) || amounts.some((t) => !(t >= 0))) return NaN;
  return roundCents(gross - amounts.reduce((sum, t) => sum + t, 0) + allowance);
}

/**
 * A payday as a checklist: gross pay, then each deduction with a tick (taken
 * this payday) and its amount, anything else taken just this once, PERA, and
 * the net pay that lands. Amounts can be changed; a salary loan pays its
 * scheduled payment, so only its tick can.
 */
function PayLines({
  id,
  breakdown,
  texts,
  taken,
  onChange,
  onTake,
}: {
  id: string;
  breakdown: PayBreakdown;
  texts: PayTexts;
  taken: boolean[];
  onChange: (texts: PayTexts) => void;
  onTake: (index: number, taken: boolean) => void;
}) {
  const net = netOf(texts, taken);
  const amountField = (key: string, label: string, value: string, set: (v: string) => void) => (
    <div className="relative w-32 shrink-0">
      <span
        aria-hidden="true"
        className="absolute top-1/2 left-3 -translate-y-1/2 font-bold text-muted"
      >
        ₱
      </span>
      <AmountInput
        id={`pay-${id}-${key}`}
        aria-label={label}
        value={value}
        onChange={set}
        placeholder="0.00"
        className={`${FIELD_CLASS} h-11 w-full pl-7 text-right`}
      />
    </div>
  );
  const extras = texts.extras ?? [];
  const setExtra = (i: number, patch: Partial<(typeof extras)[number]>) =>
    onChange({ ...texts, extras: extras.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  // Contributions, then tax and the rest, then salary loans: a heading over each.
  const groupOf = (d: PayBreakdown["deductions"][number]) =>
    d.loanPaymentId ? "Salary loans" : isContribution(d.kind) ? "Contributions" : "Taken too";
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={`pay-${id}-gross`} className="min-w-0 flex-1 truncate font-bold">
          Gross pay
        </label>
        {amountField("gross", "Gross pay", texts.gross, (v) => onChange({ ...texts, gross: v }))}
      </div>
      {breakdown.deductions.map((d, i) => {
        const on = taken[i];
        const group = groupOf(d);
        return (
          <div key={`d${i}`} className="flex flex-col gap-1.5">
            {(i === 0 || groupOf(breakdown.deductions[i - 1]) !== group) && (
              <span className="mt-1 text-footnote font-extrabold text-muted uppercase">
                {group}
              </span>
            )}
            <div className="flex min-h-10 items-center justify-between gap-3">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(e) => onTake(i, e.target.checked)}
                  className="h-5 w-5 shrink-0 accent-sea-mark"
                />
                <span className={`truncate ${on ? "" : "text-muted line-through"}`}>
                  − {d.name}
                </span>
              </label>
              {d.loanPaymentId ? (
                <span className={`shrink-0 font-bold ${on ? "" : "text-muted line-through"}`}>
                  {formatPeso(d.amount)}
                </span>
              ) : (
                <div className={on ? "" : "opacity-50"}>
                  {amountField(`d${i}`, d.name, texts.deductions[i], (v) =>
                    onChange({
                      ...texts,
                      deductions: texts.deductions.map((t, j) => (j === i ? v : t)),
                    }),
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {extras.map((x, i) => (
        <div key={`x${i}`} className="flex min-h-10 items-center justify-between gap-2">
          <input
            aria-label="What else was taken"
            value={x.name}
            maxLength={40}
            onChange={(e) => setExtra(i, { name: e.target.value })}
            placeholder="What for?"
            className={`${FIELD_CLASS} h-11 flex-1 px-3`}
          />
          {amountField(`x${i}`, x.name || "Something else taken", x.amount, (v) =>
            setExtra(i, { amount: v }),
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange({ ...texts, extras: [...extras, { name: "", amount: "" }] })}
        className="h-11 self-start font-extrabold text-sea-dark"
      >
        + Add another
      </button>
      {breakdown.allowance && (
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={`pay-${id}-allowance`} className="min-w-0 flex-1 truncate font-bold">
            + {breakdown.allowance.name}
          </label>
          {amountField("allowance", breakdown.allowance.name, texts.allowance ?? "", (v) =>
            onChange({ ...texts, allowance: v }),
          )}
        </div>
      )}
      <div className="flex items-baseline justify-between gap-3 border-t-2 border-line-soft pt-1.5">
        <span className="font-extrabold">= Net pay</span>
        <span className={`font-extrabold ${net > 0 ? "" : "text-coral-text"}`}>
          {Number.isFinite(net) && net > 0 ? formatPeso(net) : "Check the amounts"}
        </span>
      </div>
    </div>
  );
}
