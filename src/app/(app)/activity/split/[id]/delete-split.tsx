"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteSplit } from "@/app/people-actions";
import { ConfirmButton } from "@/components/confirm-sheet";

/** Deletes the whole bill: your share and every person's pautang. Asks first. */
export function DeleteSplit({ splitId, back }: { splitId: string; back: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function remove() {
    startTransition(async () => {
      const result = await deleteSplit(splitId);
      if (result.error) setError(result.error);
      else router.push(back);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
        {error}
      </p>
      <ConfirmButton
        title="Delete this split?"
        message="Your share and what each person owes for it go too. This can't be undone."
        confirmLabel="Delete split"
        onConfirm={remove}
        disabled={pending}
        className="h-14 rounded-2xl bg-card font-extrabold text-coral-text disabled:opacity-60"
      >
        {pending ? "Deleting…" : "Delete this split"}
      </ConfirmButton>
    </div>
  );
}
