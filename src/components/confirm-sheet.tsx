"use client";

import { useEffect, useId, useRef, useState } from "react";

// Asks before something you can't take back: a sheet from the bottom on
// phones, a small dialog from sm up. The red button says what it does, and
// Cancel, Esc and tapping outside all leave things as they were.

export type ConfirmText = {
  /** The question, naming the thing: "Remove Meralco?" */
  title: string;
  /** What goes and what stays. */
  message: React.ReactNode;
  /** The red button, starting with the verb: "Remove bill". */
  confirmLabel: string;
  cancelLabel?: string;
};

export function ConfirmSheet({
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: ConfirmText & { onConfirm: () => void; onCancel: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Start on the safe button, so Enter can't delete anything by itself.
    cancelRef.current?.focus();
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-message`}
      // These stop here: a form or dialog around this one listens for them too.
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && downOnBackdrop.current) onCancel();
        downOnBackdrop.current = false;
      }}
      className="mx-auto mt-auto mb-0 w-full max-w-md bg-transparent p-0 text-base font-normal whitespace-normal text-ink backdrop:bg-scrim/50 sm:m-auto"
    >
      <div className="flex flex-col gap-2.5 px-3 pb-[max(12px,env(safe-area-inset-bottom))] text-center">
        <div className="flex flex-col gap-3.5 rounded-3xl bg-card px-4 pt-5 pb-4">
          <div className="flex flex-col gap-1 px-1">
            <h2 id={`${id}-title`} className="font-display text-xl font-semibold break-words">
              {title}
            </h2>
            <div id={`${id}-message`} className="text-sm text-muted">
              {message}
            </div>
          </div>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-14 rounded-2xl bg-coral px-4 py-2 text-lg font-extrabold text-white"
          >
            {confirmLabel}
          </button>
        </div>
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          className="min-h-14 rounded-2xl bg-card px-4 py-2 text-lg font-extrabold text-ink"
        >
          {cancelLabel}
        </button>
      </div>
    </dialog>
  );
}

/** A delete or remove button that asks first, then runs `onConfirm`. */
export function ConfirmButton({
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  children,
  ...button
}: ConfirmText & { onConfirm: () => void } & Omit<
    React.ComponentProps<"button">,
    "title" | "onClick" | "type" | "ref"
  >) {
  const [asking, setAsking] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  function close() {
    setAsking(false);
    ref.current?.focus();
  }
  return (
    <>
      <button
        {...button}
        ref={ref}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setAsking(true)}
      >
        {children}
      </button>
      {asking && (
        <ConfirmSheet
          title={title}
          message={message}
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          onCancel={close}
          onConfirm={() => {
            close();
            onConfirm();
          }}
        />
      )}
    </>
  );
}
