"use client";

import { useEffect, useSyncExternalStore } from "react";

// One short message after a save, like "Saved · ₱59 · Dec 16 bill". It lives
// outside any form, so it stays up while the form closes and the page changes.

/** One thing you can do about it, like Undo. */
type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; detail?: string; action?: ToastAction };

let current: Toast | null = null;
let nextId = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/**
 * Shows `text` for a few seconds, replacing any message already up. A
 * `detail` goes on a second line, and the toast stays up a little longer.
 * With an `action`, longer still: time to tap it.
 */
export function showToast(text: string, detail?: string, action?: ToastAction) {
  current = { id: (nextId += 1), text, ...(detail && { detail }), ...(action && { action }) };
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const TOAST_MS = 3000;
const DETAIL_MS = 4500;
const ACTION_MS = 8000;

/** Where the message shows: above the bottom bar on phones, bottom corner on desktop. */
export function Toaster() {
  const toast = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () => {
        if (current?.id === toast.id) {
          current = null;
          emit();
        }
      },
      toast.action ? ACTION_MS : toast.detail ? DETAIL_MS : TOAST_MS,
    );
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom))] z-40 flex justify-center px-4 lg:bottom-6"
    >
      {toast && (
        <span
          key={toast.id}
          className={`flex items-center gap-3 bg-ink px-4 py-2.5 text-sm font-extrabold text-mint shadow-lg ${
            toast.detail ? "rounded-2xl" : "rounded-full"
          }`}
        >
          <span className="flex min-w-0 flex-col">
            {toast.text}
            {toast.detail && <span className="font-bold text-mint/80">{toast.detail}</span>}
          </span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                const { run } = toast.action!;
                current = null;
                emit();
                run();
              }}
              className="pointer-events-auto -my-1 -mr-2 h-11 shrink-0 rounded-full px-3 text-mint underline"
            >
              {toast.action.label}
            </button>
          )}
        </span>
      )}
    </div>
  );
}
