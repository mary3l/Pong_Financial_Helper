"use client";

import { useState, useTransition } from "react";
import { setStudentMode } from "@/app/student-actions";

// Settings › Student: an allowance instead of a payslip. Payroll is hidden,
// not deleted, so turning it off brings everything back.
export function StudentSwitch({ on }: { on: boolean }) {
  const [checked, setChecked] = useState(on);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(next: boolean) {
    setError(null);
    setChecked(next);
    startTransition(async () => {
      const result = await setStudentMode(next);
      if (result.error) {
        setChecked(!next);
        setError(result.error);
      }
    });
  }

  return (
    <div className="flex flex-col gap-1 py-2.5">
      <label className="flex min-h-11 items-center justify-between gap-3">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-bold">Student</span>
          <span className="text-footnote text-muted">Allowance instead of pay</span>
        </span>
        <input
          type="checkbox"
          checked={checked}
          disabled={pending}
          onChange={(e) => toggle(e.target.checked)}
          className="h-5 w-5 shrink-0 accent-sea-mark"
        />
      </label>
      <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
        {error}
      </p>
    </div>
  );
}
