"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { movePlanned } from "@/app/plan-actions";
import { skipSaving, undoSkip } from "@/app/saving-actions";
import { CloseIcon } from "@/components/icons";
import { LogButton } from "@/components/log-button";
import { Pong } from "@/components/pong";
import type { Account } from "@/lib/data";
import { formatShortDay } from "@/lib/dates";
import type { ForecastItem } from "@/lib/forecast";
import { formatPeso } from "@/lib/money";
import { shortfallTitle, type Fix, type Shortfall } from "@/lib/shortfall";

type Result = { error?: string };
/** What you just did here, with a way back. It outlives the refresh that follows. */
type Done = { text: string; undo: () => Promise<Result> };

const PRIMARY = "bg-sea text-white";
const SOFT = "bg-sea-tint text-sea-dark";
const BUTTON =
  "flex min-h-11 items-center justify-center rounded-xl px-4 py-2 text-center font-extrabold disabled:opacity-60";

export function FixIt({
  mode,
  today,
  shortfall,
  fixes,
  waiting,
  accounts,
  payKnown,
  hasPayday,
  nextPayday,
  student,
  savings,
}: {
  mode: "modal" | "page";
  today: string;
  /** Null: every bill ahead is covered. */
  shortfall: Shortfall | null;
  fixes: Fix[];
  /** A payday that's passed and isn't added yet: the shortfall may not be real. */
  waiting: ForecastItem | null;
  accounts: Account[];
  payKnown: boolean;
  hasPayday: boolean;
  /** In student mode, the next allowance. */
  nextPayday: string | null;
  student: boolean;
  /** Pesos in savings, for when nothing else covers it. */
  savings: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const day = (date: string) => formatShortDay(date, today);

  function run(action: () => Promise<Result>, after: Done | null) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) setError(result.error);
      else setDone(after);
    });
  }

  function apply(fix: Fix) {
    if (fix.kind === "move") {
      run(() => movePlanned(fix.id, fix.to!), {
        text: `Moved ${fix.name} to ${day(fix.to!)}`,
        undo: () => movePlanned(fix.id, fix.dueOn!),
      });
    } else {
      run(() => skipSaving(fix.id, fix.dueOn!), {
        text: `Skipped ${day(fix.dueOn!)}'s saving`,
        undo: () => undoSkip(fix.id, fix.dueOn!),
      });
    }
  }

  const covered = fixes.some((f) => f.left === 0 && !f.next);
  return (
    <div
      className={`flex flex-col gap-3 ${mode === "modal" ? "px-5 pt-3 pb-6 lg:mx-auto lg:max-w-xl lg:p-7" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="font-display text-2xl font-semibold">
            {shortfall ? shortfallTitle(shortfall, today) : "You're covered"}
          </h1>
          <p className="text-sm text-muted">
            {shortfall
              ? shortfall.lowest < 0
                ? `Includes the ${formatPeso(shortfall.floor)} I always keep in your wallets.`
                : `Your bills can be paid, but you'd have less than the ${formatPeso(shortfall.floor)} I always keep.`
              : "Every bill ahead can be paid on time."}
          </p>
          {shortfall && shortfall.starts !== shortfall.by && (
            <p className="text-sm text-muted">
              It starts {shortfall.starts === today ? "today" : day(shortfall.starts)}, with{" "}
              {shortfall.cause.name}.
            </p>
          )}
        </div>
        {mode === "modal" && (
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-card"
          >
            <CloseIcon size={18} />
          </button>
        )}
      </div>

      <div role="status" className="empty:hidden">
        {done && (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-sea-tint px-4 py-1.5 text-sm font-bold text-sea-dark">
            <span className="min-w-0">✓ {done.text}</span>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(done.undo, null)}
              className="h-11 shrink-0 px-2 font-extrabold underline disabled:opacity-60"
            >
              Undo
            </button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="rounded-xl bg-coral-tint px-4 py-3 text-sm text-coral-text">
          {error}
        </p>
      )}

      {!shortfall && (
        <div className="flex flex-col items-center gap-3 rounded-2xl bg-card p-5">
          <Pong mood="happy" size={120} decorative />
          <Link href="/plan/payments" className={`${BUTTON} ${SOFT} self-stretch`}>
            See your bills
          </Link>
        </div>
      )}

      {shortfall && waiting && (
        <section className="flex flex-col gap-2 rounded-2xl bg-card p-4">
          <h2 className="font-extrabold">Did your pay come in?</h2>
          <p className="text-footnote text-muted">
            {day(waiting.dueOn)}&apos;s pay isn&apos;t added yet. Add it first: you may not be
            short.
          </p>
          <div className="self-start">
            <LogButton item={waiting} accounts={accounts} />
          </div>
        </section>
      )}
      {shortfall && !payKnown && (
        <p className="rounded-2xl bg-sun-tint px-4 py-3 text-sm">
          I don&apos;t know {hasPayday ? "how much your pay is" : "when your payday is"}, so you may
          not be short.{" "}
          <Link href="/settings/payday" className="font-extrabold underline">
            Set your payday
          </Link>
        </p>
      )}

      {shortfall && fixes.length > 0 && (
        <ul className="flex flex-col gap-3">
          {fixes.map((fix, i) => (
            <li key={fix.key} className="flex flex-col gap-2.5 rounded-2xl bg-card p-4">
              <div className="flex flex-col gap-0.5">
                <h2 className="font-extrabold">{titleOf(fix, day)}</h2>
                <p className="text-footnote text-muted">{detailOf(fix, today, day)}</p>
              </div>
              <p
                className={`rounded-xl px-3 py-2 text-footnote font-bold ${
                  fix.left || fix.next ? "bg-sun-tint text-sun-text" : "bg-sea-tint text-sea-dark"
                }`}
              >
                {resultOf(fix, { today, day, nextPayday, student })}
              </p>
              {fix.kind === "ask" ? (
                <Link href={`/money/people/${fix.id}`} className={`${BUTTON} ${SOFT}`}>
                  Open {fix.name}&apos;s page
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => apply(fix)}
                  className={`${BUTTON} ${i === 0 ? PRIMARY : SOFT}`}
                >
                  {fix.kind === "move" ? `Move to ${day(fix.to!)}` : `Skip ${day(fix.dueOn!)}`}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {shortfall && !fixes.length && (
        <p className="rounded-2xl bg-card px-4 py-3 text-sm text-muted">
          There&apos;s nothing I can move for you here.{" "}
          <Link href="/plan/payments" className="font-extrabold text-sea-dark underline">
            See your bills
          </Link>
        </p>
      )}
      {shortfall && !covered && savings > 0 && (
        <p className="rounded-2xl bg-card px-4 py-3 text-sm text-muted">
          You also have {formatPeso(savings)} in savings. Use it only if nothing else works.{" "}
          <Link href="/money/savings" className="font-extrabold text-sea-dark underline">
            Open Savings
          </Link>
        </p>
      )}
    </div>
  );
}

type Day = (date: string) => string;

function titleOf(fix: Fix, day: Day): string {
  if (fix.kind === "move") return `Move ${fix.name} to ${day(fix.to!)}`;
  return fix.kind === "skip" ? "Skip one payday saving" : `Ask ${fix.name} to pay you back`;
}

function detailOf(fix: Fix, today: string, day: Day): string {
  const amount = formatPeso(fix.amount);
  if (fix.kind === "move") return `${amount} · planned for ${day(fix.dueOn!)}`;
  // "Save → MariBank"
  if (fix.kind === "skip") return `${amount} · ${fix.name} · ${day(fix.dueOn!)} only`;
  const promised = fix.dueOn
    ? ` · ${fix.dueOn < today ? "was due" : "promised for"} ${day(fix.dueOn)}`
    : "";
  return `Owes you ${amount}${promised}`;
}

function resultOf(
  fix: Fix,
  {
    today,
    day,
    nextPayday,
    student,
  }: { today: string; day: Day; nextPayday: string | null; student: boolean },
): string {
  const paid =
    fix.kind === "ask" ? ` if paid ${fix.to === today ? "today" : `by ${day(fix.to!)}`}` : "";
  if (fix.left) return `Helps${paid}, but still ${formatPeso(fix.left)} short`;
  if (fix.next) {
    const { amount, by } = fix.next;
    return `Covers this${paid}, but then ${formatPeso(amount)} short by ${day(by)}`;
  }
  const until = !fix.until
    ? ""
    : fix.until === nextPayday
      ? ` until ${student ? "your allowance" : "payday"}`
      : ` until ${day(fix.until)}`;
  const spend = fix.perDay ? `${formatPeso(fix.perDay)} a day` : "nothing left to spend";
  return `✓ Bills covered${paid} · ${spend}${until}`;
}
