"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ConfirmSheet } from "@/components/confirm-sheet";
import { useScrollLock } from "@/components/scroll-lock";

// Every add and edit form opens in this: a sheet from the bottom on phones,
// a centered dialog from sm up. Cancel, Esc and tapping outside all close it,
// and ask first if you changed something. Saving closes it from the form.
//
// "Changed" is by comparing: what the form shows when you first touch it,
// against what it shows when you leave. So putting a field back doesn't ask.

/**
 * Everything you can set in the form: fields, checkboxes, picked chips and
 * counters (<output>). Blank ones are left out, so opening "more options"
 * isn't a change by itself.
 */
function filledIn(root: HTMLElement): string {
  const fields = root.querySelectorAll("input, select, textarea, [aria-pressed], output");
  return JSON.stringify(
    [...fields].flatMap((el) => {
      const tick = el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type);
      const value = tick
        ? el.checked
        : el instanceof HTMLInputElement ||
            el instanceof HTMLSelectElement ||
            el instanceof HTMLTextAreaElement
          ? el.value
          : el.hasAttribute("aria-pressed")
            ? el.getAttribute("aria-pressed") === "true"
            : el.textContent;
      return value ? [[el.id || el.getAttribute("aria-label") || el.textContent, value]] : [];
    }),
  );
}

// Render it only while open ({editing && <FormDialog …>}), or pass `open`.
export function FormDialog({
  title,
  onClose,
  open = true,
  wide = false,
  cancelLabel = "Cancel",
  children,
}: {
  title: string;
  onClose: () => void;
  open?: boolean;
  /** Room for wider forms (a table of shares, two columns). */
  wide?: boolean;
  /** "Close" when there's nothing to cancel: a sheet you only read or act from. */
  cancelLabel?: string;
  children: React.ReactNode;
}) {
  // One can open inside another, so each names itself.
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  // The latest onClose, so the effect below doesn't re-run on every render.
  const close = useRef(onClose);
  const downOnBackdrop = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  // What the form showed when you first tapped, typed or landed in it.
  const before = useRef<string | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open]);

  useScrollLock(open);

  if (!open) return null;

  function firstTouch() {
    if (before.current === null && content.current) before.current = filledIn(content.current);
  }

  function leave() {
    const changed =
      before.current !== null &&
      content.current !== null &&
      filledIn(content.current) !== before.current;
    if (changed) setAsking(true);
    else close.current();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // React bubbles cancel from a dialog inside this one (AmountInput's
        // calculator): Esc there closes only that one.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        leave();
      }}
      onPointerDownCapture={firstTouch}
      onKeyDownCapture={firstTouch}
      // A press that started inside (selecting text, then letting go past
      // the edge) isn't a tap outside.
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      // A click on the backdrop lands on the <dialog> itself.
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnBackdrop.current) leave();
        downOnBackdrop.current = false;
      }}
      className={`mx-0 mt-auto mb-0 max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-3xl bg-mint p-0 text-ink backdrop:bg-scrim/50 sm:m-auto sm:max-h-[calc(100dvh-48px)] sm:w-[calc(100%-48px)] sm:rounded-3xl sm:shadow-[0_24px_60px_rgba(18,48,42,0.35)] ${
        wide ? "sm:max-w-2xl" : "sm:max-w-lg"
      }`}
    >
      <div className="sticky top-0 z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-mint px-5 pt-3 pb-1.5">
        <button
          type="button"
          onClick={leave}
          className="-ml-2 h-11 justify-self-start rounded-xl px-2 text-lg font-bold text-sea-dark"
        >
          {cancelLabel}
        </button>
        <h2
          id={titleId}
          className="min-w-0 text-center font-display text-xl leading-tight font-semibold wrap-anywhere"
        >
          {title}
        </h2>
      </div>
      <div
        ref={content}
        onFocusCapture={firstTouch}
        className="px-5 pt-1 pb-[max(20px,env(safe-area-inset-bottom))]"
      >
        {children}
      </div>
      {asking && (
        <ConfirmSheet
          title="Discard your changes?"
          message="What you changed here hasn't been saved."
          confirmLabel="Discard changes"
          cancelLabel="Keep editing"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            close.current();
          }}
        />
      )}
    </dialog>
  );
}
