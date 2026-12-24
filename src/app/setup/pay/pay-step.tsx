"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  saveAllowance,
  savePayThatVaries,
  savePayrollSettings,
  setEmployment,
  setPaydayWallet,
} from "@/app/payroll-actions";
import { setStudentMode, startAsStudent, type StudentResult } from "@/app/student-actions";
import { AmountInput } from "@/components/amount-input";
import { ChoiceChip, FIELD_CLASS } from "@/components/choice-chip";
import { DayPicker } from "@/components/day-picker";
import {
  PaydayPicker,
  choiceFrom,
  scheduleFrom,
  type PaydayChoice,
} from "@/components/payday-picker";
import type { Account } from "@/lib/data";
import { addDays } from "@/lib/dates";
import { accountTypeLabel, formatPeso, parseAmount, paysInPesos } from "@/lib/money";
import {
  DEFAULT_CUTOFF_WEEKDAY,
  EMPLOYMENTS,
  KINSENA,
  coversText,
  cutoffRuleOf,
  dailyFromMonthly,
  isEmployee,
  type Employment,
  type PayrollSettings,
} from "@/lib/payroll";
import { WEEKDAYS, type Frequency, type Schedule } from "@/lib/schedule";
import {
  ALLOWANCE_MAX_DAYS,
  WORKER_MODE,
  allowanceDateProblem,
  type StudentMode,
} from "@/lib/student";

type Who = Employment | "student" | "irregular";
type How = "month" | "day" | "varies";
type Question =
  "who" | "nextAllowance" | "often" | "how" | "payday" | "amount" | "allowance" | "account";

const OFTEN: { value: Frequency; label: string; hint: string }[] = [
  { value: "daily", label: "Every work day", hint: "Paid the same day" },
  { value: "weekly", label: "Weekly", hint: "4 or 5 paydays a month" },
  { value: "twice_monthly", label: "Twice a month", hint: "Like the 15th and 30th" },
  { value: "monthly", label: "Monthly", hint: "Once a month" },
];

const HOW: { value: How; label: string; hint: string }[] = [
  { value: "month", label: "Fixed monthly salary", hint: "The same every month" },
  { value: "day", label: "Per day I work", hint: "No work, no pay" },
  { value: "varies", label: "It changes each time", hint: "Freelance, sales, own business" },
];

/** Monday first, Sunday last. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** PERA is ₱2,000 a month for government employees. */
const USUAL_PERA = "2000";

/**
 * Your pay, one question per screen: how you get money, how often you're
 * paid, how it's set, your payday, the amount, PERA, and the account it goes
 * to. Step 3 of setup, and the Pay page when there's no pay yet (`onDone`).
 */
export function PayStep({
  today,
  next,
  onDone,
  student = WORKER_MODE,
  accounts = [],
  payday: saved = null,
}: {
  today: string;
  /** Setup: where to go after, for employees and everyone else. */
  next?: { employee: string; other: string };
  /** On the Pay page: called once it's saved. */
  onDone?: () => void;
  /** Student mode as saved: Back from a later step keeps the choice. */
  student?: StudentMode;
  accounts?: Account[];
  /** The payday you have: starts the questions with it picked. */
  payday?: (Schedule & { accountId: string | null; amount: number | null }) | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const [who, setWho] = useState<Who | null>(student.student ? "student" : null);
  const [nextAllowance, setNextAllowance] = useState(student.nextAllowanceOn ?? "");
  const [often, setOften] = useState<Frequency | null>(saved?.frequency ?? null);
  const [how, setHow] = useState<How | null>(null);
  const [choice, setChoice] = useState<PaydayChoice>(() => choiceFrom(saved, "twice_monthly"));
  // Which days each pay covers. Twice a month: 1 and 16 is "1–15 and 16–end".
  const [cutoffDays, setCutoffDays] = useState<[string, string]>([
    String(KINSENA[0]),
    String(KINSENA[1]),
  ]);
  const [cutoffWeekday, setCutoffWeekday] = useState(DEFAULT_CUTOFF_WEEKDAY);
  const [cutoffMonthDay, setCutoffMonthDay] = useState("1");
  const [amountText, setAmountText] = useState("");
  const [getsAllowance, setGetsAllowance] = useState<boolean | null>(null);
  const [allowanceText, setAllowanceText] = useState("");
  const wallets = accounts.filter((a) => paysInPesos(a) && !a.archived);
  const [account, setAccount] = useState(
    () => (wallets.find((w) => w.id === saved?.accountId) ?? wallets[0])?.id ?? null,
  );

  const employee = who !== null && who !== "student" && who !== "irregular" && isEmployee(who);
  const allowanceWord = who === "government" ? "PERA" : "an allowance";
  // The questions left depend on the answers so far.
  const questions: Question[] =
    who === "student"
      ? ["who", "nextAllowance"]
      : who === "irregular"
        ? ["who"]
        : [
            "who",
            "often",
            "how",
            "payday",
            "amount",
            ...(employee && how !== "varies" ? (["allowance"] as const) : []),
            ...(wallets.length ? (["account"] as const) : []),
          ];
  const question = questions[Math.min(at, questions.length - 1)];
  const isLast = question === questions.at(-1) && who !== null;

  // Screen readers start each new question from its heading.
  const shown = useRef(question);
  useEffect(() => {
    if (shown.current === question) return;
    shown.current = question;
    heading.current?.focus();
  }, [question]);

  const amount = amountText.trim() ? parseAmount(amountText) : null;
  const picked = scheduleFrom({ ...choice, kind: often ?? "twice_monthly" });
  const cutoffs = {
    frequency: often ?? ("twice_monthly" as const),
    ...(often === "twice_monthly"
      ? {
          cutoffDays: [Number(cutoffDays[0]), Number(cutoffDays[1])].sort((a, b) => a - b) as [
            number,
            number,
          ],
        }
      : {}),
    ...(often === "weekly" ? { cutoffWeekday } : {}),
    ...(often === "monthly" ? { cutoffMonthDay: Number(cutoffMonthDay) } : {}),
  };

  /** What's wrong with the answer on screen, or null. */
  function problem(): string | null {
    switch (question) {
      case "who":
        return who ? null : "Pick how you get money.";
      case "nextAllowance":
        return nextAllowance ? allowanceDateProblem(nextAllowance, today) : null;
      case "often":
        return often ? null : "Pick how often you're paid.";
      case "how":
        return how ? null : "Pick how your pay is set.";
      case "payday":
        if (picked.error || !picked.schedule) return picked.error ?? "Pick when you get paid.";
        return often === "twice_monthly" && cutoffDays[0] === cutoffDays[1]
          ? "Pick two different days for what each pay covers."
          : null;
      case "amount":
        if (how === "varies")
          return amount === null || amount > 0 ? null : "Check the amount, or leave it blank.";
        return amount !== null && amount > 0
          ? null
          : how === "month"
            ? "Enter your monthly salary."
            : "Enter your daily rate.";
      case "allowance":
        if (getsAllowance === null) return "Pick yes or no.";
        return !getsAllowance || parseAmount(allowanceText) > 0 ? null : "Enter how much you get.";
      case "account":
        return account ? null : "Pick an account.";
    }
  }

  /** Saves everything. The first thing that can't be saved is the message shown. */
  async function saveAll(): Promise<{ error?: string }> {
    if (who === "student") return startAsStudent(nextAllowance || null);
    // Picked Student before, now working: student mode goes off first.
    const left: StudentResult = student.student ? await setStudentMode(false) : {};
    if (left.error || who === "irregular") return left;
    const schedule = picked.schedule!;
    const earns = who as Employment;

    if (how === "varies") {
      const result = await savePayThatVaries(schedule, amount);
      if (result.error) return result;
    } else {
      const own = earns === "self";
      const settings: PayrollSettings = {
        dailyRate: how === "month" ? dailyFromMonthly(amount!) : amount!,
        monthlyPay: how === "month" ? amount : null,
        hoursPerDay: 8,
        startTime: "08:00",
        overtimeRate: 1,
        monthlyBase: null,
        startedOn: null,
        // Self-employed pay their own; employees' offices take them (setEmployment).
        paySss: own,
        payPhilhealth: own,
        payPagibig: own,
        payTax: own,
        sssAmount: null,
        philhealthAmount: null,
        pagibigAmount: null,
        ...cutoffs,
      };
      const result = await savePayrollSettings(settings, null, schedule);
      if (result.error) return result;
      const set = await setEmployment(earns);
      if (set.error) return set;
      if (employee) {
        const extra = await saveAllowance(getsAllowance ? parseAmount(allowanceText) : 0);
        if (extra.error) return extra;
      }
    }
    return account ? setPaydayWallet(account) : {};
  }

  function forward() {
    const wrong = problem();
    setError(wrong);
    if (wrong) return;
    if (!isLast) return setAt((i) => i + 1);
    startTransition(async () => {
      const result = await saveAll();
      if (result.error) return setError(result.error);
      if (onDone) onDone();
      else router.push(employee && how !== "varies" ? next!.employee : next!.other);
    });
  }

  /** Answers a question; anything typed wrong before no longer shows. */
  const answer =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setError(null);
      set(v);
    };

  const titles: Record<Question, string> = {
    who: "How do you get money?",
    nextAllowance: "When is your next allowance?",
    often: "How often are you paid?",
    how: "How is your pay set?",
    payday: often === "twice_monthly" ? "When are your paydays?" : "When is your payday?",
    amount:
      how === "month"
        ? "What's your monthly salary?"
        : how === "day"
          ? "How much are you paid a day?"
          : "How much do you usually get?",
    allowance: `Do you get ${allowanceWord}?`,
    account: "Where does your pay go?",
  };

  const pesoField = (id: string, value: string, onChange: (v: string) => void, label: string) => (
    <div className="relative">
      <span
        aria-hidden="true"
        className="absolute top-1/2 left-4 -translate-y-1/2 font-display text-2xl font-semibold text-muted"
      >
        ₱
      </span>
      <AmountInput
        id={id}
        value={value}
        onChange={onChange}
        placeholder="0.00"
        aria-label={label}
        className="h-16 w-full rounded-2xl border-2 border-line bg-card px-10 text-center font-display text-3xl font-semibold outline-none focus:border-sea-mark"
      />
    </div>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        forward();
      }}
      className="flex flex-1 flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        {at > 0 && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setAt((i) => Math.min(i, questions.length - 1) - 1);
            }}
            className="-ml-2 h-11 self-start rounded-xl px-2 text-lg font-bold text-sea-dark"
          >
            ‹ Back
          </button>
        )}
        <h2
          id="pay-question"
          ref={heading}
          tabIndex={-1}
          className="font-display text-2xl font-semibold outline-none"
        >
          {titles[question]}
        </h2>
      </div>

      {question === "who" && (
        <Options
          options={[
            ...EMPLOYMENTS,
            ...(onDone
              ? []
              : [
                  { value: "student" as const, label: "Student" },
                  { value: "irregular" as const, label: "No regular pay" },
                ]),
          ]}
          value={who}
          onPick={answer((v: Who) => {
            setWho(v);
            setGetsAllowance(null);
            setAllowanceText(v === "government" ? USUAL_PERA : "");
          })}
        />
      )}

      {question === "nextAllowance" && (
        <input
          id="next-allowance"
          type="date"
          aria-label="Next allowance"
          value={nextAllowance}
          min={addDays(today, 1)}
          max={addDays(today, ALLOWANCE_MAX_DAYS)}
          onChange={(e) => answer(setNextAllowance)(e.target.value)}
          className={FIELD_CLASS}
        />
      )}

      {question === "often" && (
        <Options
          options={OFTEN}
          value={often}
          onPick={answer((v: Frequency) => {
            setOften(v);
            // Paid by the day there's no month's salary to split.
            if (v === "daily" && how === "month") setHow(null);
          })}
        />
      )}

      {question === "how" && (
        <Options
          options={HOW.filter((h) => often !== "daily" || h.value !== "month")}
          value={how}
          onPick={answer((v: How) => {
            if (v !== how)
              setAmountText(v === "varies" && saved?.amount ? String(saved.amount) : "");
            setHow(v);
          })}
        />
      )}

      {question === "payday" && often && (
        <div className="flex flex-col gap-4 rounded-2xl bg-card p-4">
          <PaydayPicker
            value={{ ...choice, kind: often }}
            onChange={answer(setChoice)}
            kinds={[often]}
            idPrefix="setup-pay"
            labelledBy="pay-question"
          />
          {how !== "varies" && often !== "daily" && (
            <details className="border-t border-line-soft pt-3">
              <summary className="cursor-pointer text-sm font-bold text-sea-dark">
                {coversText(cutoffRuleOf(cutoffs)).replace(/^./, (c) => c.toUpperCase())} · Change
              </summary>
              <div className="pt-3">
                {often === "twice_monthly" && (
                  <div className="grid grid-cols-2 gap-3">
                    <DayPicker
                      id="cutoff-day1"
                      label="1st cutoff starts"
                      value={cutoffDays[0]}
                      onChange={(v) => setCutoffDays([v, cutoffDays[1]])}
                    />
                    <DayPicker
                      id="cutoff-day2"
                      label="2nd cutoff starts"
                      value={cutoffDays[1]}
                      onChange={(v) => setCutoffDays([cutoffDays[0], v])}
                    />
                  </div>
                )}
                {often === "weekly" && (
                  <div className="flex flex-col gap-1.5">
                    <span id="cutoff-weekday-label" className="text-sm font-bold">
                      Your work week starts on
                    </span>
                    <div
                      role="group"
                      aria-labelledby="cutoff-weekday-label"
                      className="flex flex-wrap gap-2"
                    >
                      {WEEK_ORDER.map((d) => (
                        <ChoiceChip
                          key={d}
                          selected={cutoffWeekday === d}
                          onClick={() => setCutoffWeekday(d)}
                          className={cutoffWeekday === d ? "" : "bg-mint"}
                        >
                          {WEEKDAYS[d].slice(0, 3)}
                        </ChoiceChip>
                      ))}
                    </div>
                  </div>
                )}
                {often === "monthly" && (
                  <DayPicker
                    id="cutoff-month-day"
                    label="Your cutoff starts on"
                    value={cutoffMonthDay}
                    onChange={setCutoffMonthDay}
                  />
                )}
              </div>
            </details>
          )}
        </div>
      )}

      {question === "amount" && (
        <div className="flex flex-col gap-2">
          {pesoField(
            "pay-amount",
            amountText,
            answer(setAmountText),
            how === "month" ? "Monthly salary" : how === "day" ? "Daily rate" : "Usual pay",
          )}
          <p className="text-center text-sm text-muted">
            {how === "month"
              ? `Before deductions${who === "government" ? ", without PERA" : ""}.`
              : how === "day"
                ? "Before deductions."
                : "Each payday. Leave it blank if you're not sure: you type the real amount when it comes in."}
          </p>
        </div>
      )}

      {question === "allowance" && (
        <div className="flex flex-col gap-3">
          <div role="group" aria-labelledby="pay-question" className="flex gap-2">
            {[true, false].map((yes) => (
              <ChoiceChip
                key={String(yes)}
                selected={getsAllowance === yes}
                onClick={() => answer(setGetsAllowance)(yes)}
                className="h-14 flex-1 text-lg"
              >
                {yes ? "Yes" : "No"}
              </ChoiceChip>
            ))}
          </div>
          {getsAllowance && (
            <>
              {pesoField(
                "pay-allowance",
                allowanceText,
                answer(setAllowanceText),
                who === "government" ? "PERA each month" : "Allowance each month",
              )}
              <p className="text-center text-sm text-muted">
                Each month, added to your first payday.
              </p>
            </>
          )}
        </div>
      )}

      {question === "account" && (
        <Options
          options={wallets.map((w) => ({
            value: w.id,
            label: w.name,
            hint: accountTypeLabel(w.type),
            aside: formatPeso(w.balance),
          }))}
          value={account}
          onPick={answer(setAccount)}
        />
      )}

      <div className="mt-auto flex flex-col gap-2 pt-2">
        <p role="alert" className="min-h-5 text-sm font-bold text-coral-text">
          {error}
        </p>
        <button
          type="submit"
          disabled={pending}
          className="h-14 rounded-2xl bg-sun text-lg font-extrabold text-ink disabled:opacity-60"
        >
          {pending ? "Saving…" : isLast && onDone ? "Done" : "Next"}
        </button>
        {next && (
          <Link
            href={next.other}
            className="flex h-11 items-center justify-center font-extrabold text-sea-dark"
          >
            Skip for now
          </Link>
        )}
      </div>
    </form>
  );
}

/** A list to pick one from, each as a full-width row. */
function Options<T extends string>({
  options,
  value,
  onPick,
}: {
  options: { value: T; label: string; hint?: string; aside?: string }[];
  value: T | null;
  onPick: (v: T) => void;
}) {
  return (
    <div role="group" aria-labelledby="pay-question" className="flex flex-col gap-2">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(o.value)}
            className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left ${
              on ? "border-sea-mark bg-sea-tint" : "border-transparent bg-card hover:bg-sea-tint"
            }`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-bold">{o.label}</span>
              {o.hint && <span className="text-footnote text-muted">{o.hint}</span>}
            </span>
            {o.aside && <span className="shrink-0 font-bold">{o.aside}</span>}
            <span
              aria-hidden="true"
              className={`w-5 shrink-0 text-center font-extrabold text-sea-dark ${on ? "" : "invisible"}`}
            >
              ✓
            </span>
          </button>
        );
      })}
    </div>
  );
}
