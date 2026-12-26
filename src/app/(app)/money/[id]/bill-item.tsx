"use client";

import { useState } from "react";
import { FormDialog } from "@/components/form-dialog";
import { ChevronIcon } from "@/components/icons";
import { formatPeso } from "@/lib/money";

/**
 * One item on a credit line's bill: what it is, when you bought it and how
 * much. Tapping it opens the rest: pay only this, edit, remove.
 */
export function BillItem({
  name,
  meta,
  where,
  amount,
  children,
}: {
  name: string;
  /** "Bought Nov 12 · Cyra pays this". Two items with the same name differ here. */
  meta: string;
  /** Which bill it's on, for the sheet. */
  where: string;
  amount: number;
  /** What you can do with it. */
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="-mx-2 flex min-h-14 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-line-soft"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-bold">{name}</span>
          <span className="text-footnote text-muted">{meta}</span>
        </span>
        <span className="font-display text-lg font-semibold">{formatPeso(amount)}</span>
        <ChevronIcon size={18} className="-ml-1 shrink-0 text-muted" />
      </button>
      {open && (
        <FormDialog title={name} cancelLabel="Close" onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3 pb-1">
            <div className="flex flex-col items-center gap-0.5 text-center">
              <span className="font-display text-3xl font-semibold">{formatPeso(amount)}</span>
              <span className="text-sm text-muted">{meta}</span>
              <span className="text-sm text-muted">{where}</span>
            </div>
            {children}
          </div>
        </FormDialog>
      )}
    </>
  );
}
