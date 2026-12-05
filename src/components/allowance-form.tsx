"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setNextAllowance } from "@/app/student-actions";
import { FIELD_CLASS } from "@/components/choice-chip";
import { showToast } from "@/components/toast";
import { addDays } from "@/lib/dates";
import { ALLOWANCE_MAX_DAYS, allowanceDateProblem } from "@/lib/student";

// Student mode: the day you expect your next allowance. Safe to spend makes
// your money last until then. Clear it and Pong asks again.
export function AllowanceForm({ saved, today }: { saved: string | null; today: string }) {
  const router = useRouter();
  const [date, setDate] = useState(saved ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(value: string | null) {
    setError(null);
    if (value !== null) {
      const problem = allowanceDateProblem(value, today);
      if (problem) return setError(problem);
    }
    startTransition(async () => {
      const result = await setNextAllowance(value);
      if (result.error) return setError(result.error);
      showToast(value ? "Next allowance saved" : "Next allowance cleared");
      router.push("/");
    });
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-3xl bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit(date);
      }}
    >
      <label htmlFor="next-allowance" className="text-base font-extrabold">
        Next allowance
      </label>
      <input
        id="next-allowance"
        type="date"
        value={date}
        min={addDays(today, 1)}
        max={addDays(today, ALLOWANCE_MAX_DAYS)}
        onChange={(e) => setDate(e.target.value)}
        className={FIELD_CLASS}
      />
      <p role="alert" className="min-h-5 text-sm font-bold text-coral-text">
        {error}
      </p>
      <button
        type="submit"
        disabled={pending}
        className="h-[52px] rounded-[18px] bg-sun font-extrabold text-ink disabled:opacity-60"
      >
        {pending ? "Saving…" : "Save"}
      </button>
      {saved && (
        <button
          type="button"
          disabled={pending}
          onClick={() => submit(null)}
          className="flex h-11 items-center justify-center font-extrabold text-coral-text disabled:opacity-60"
        >
          Clear
        </button>
      )}
    </form>
  );
}
