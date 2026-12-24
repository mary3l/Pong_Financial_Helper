import { addDays } from "@/lib/dates";
import type { ForecastItem } from "@/lib/forecast";
import { formatPeso, roundCents } from "@/lib/money";

// What Pong sends to your phone, worked out from the same forecast items
// Home shows under Coming up (see 0033_push_notifications.sql). Pure, so the
// rules are easy to test: the daily job only sends what this returns.

/** How far ahead reminders are written; opening Home moves the window along. */
export const PUSH_DAYS = 30;

export type PushReminderKind = "bill" | "payday" | "people" | "nudge";

export type PushReminder = {
  send_on: string;
  kind: PushReminderKind;
  /** One send per source: e.g. `bill|2026-12-05|today`. */
  source: string;
  title: string;
  body: string;
  /** The screen tapping it opens. */
  url: string;
};

const isSaving = (i: ForecastItem) => i.setAsideTo !== undefined;
const isBill = (i: ForecastItem) =>
  i.flow === "out" && !isSaving(i) && ["bill", "planned", "installment"].includes(i.kind);

function amountText(items: ForecastItem[]): string {
  const known = items.filter((i) => i.amount !== null);
  if (!known.length) return "";
  const total = roundCents(known.reduce((sum, i) => sum + i.amount!, 0));
  const about = items.some((i) => i.estimate) || known.length < items.length;
  return `${about ? "About " : ""}${formatPeso(total)}`;
}

/**
 * The reminders from today through the next PUSH_DAYS days:
 * - bills, cards, installments and planned payments: the day before and on
 *   the day (several on one day become one notification);
 * - payday: on the day, with what goes to savings (student mode: the next
 *   allowance instead, on the day you set);
 * - utang/pautang: on the day it's due;
 * - on the last day, a nudge to open Pong so reminders keep coming.
 * Anything already paid or received is left out.
 */
export function pushReminders(
  items: ForecastItem[],
  today: string,
  allowanceOn: string | null = null,
): PushReminder[] {
  const until = addDays(today, PUSH_DAYS);
  const inWindow = (d: string) => d >= today && d < until;
  const open = items.filter((i) => !i.transactionId);
  const out: PushReminder[] = [];

  // Bills, grouped by due day.
  const bills = new Map<string, ForecastItem[]>();
  for (const i of open.filter(isBill)) {
    bills.set(i.dueOn, [...(bills.get(i.dueOn) ?? []), i]);
  }
  for (const [due, list] of [...bills].sort(([a], [b]) => a.localeCompare(b))) {
    for (const when of ["tomorrow", "today"] as const) {
      const sendOn = when === "today" ? due : addDays(due, -1);
      if (!inWindow(sendOn)) continue;
      out.push({
        send_on: sendOn,
        kind: "bill",
        source: `bill|${due}|${when}`,
        title:
          list.length === 1 ? `${list[0].name} due ${when}` : `${list.length} payments due ${when}`,
        body: amountText(list),
        url: "/plan/payments",
      });
    }
  }

  // Paydays, with what goes into savings that day.
  for (const pay of open.filter((i) => i.kind === "payday" && inWindow(i.dueOn))) {
    const saving = open.filter((i) => isSaving(i) && i.dueOn === pay.dueOn && i.amount);
    const toSave = roundCents(saving.reduce((sum, i) => sum + i.amount!, 0));
    const parts = [
      pay.amount ? `${pay.estimate ? "About " : ""}${formatPeso(pay.amount)}` : "",
      toSave ? `${formatPeso(toSave)} to savings` : "",
    ].filter(Boolean);
    out.push({
      send_on: pay.dueOn,
      kind: "payday",
      source: `payday|${pay.dueOn}`,
      title: "Did your pay come in?",
      body: parts.join(" · "),
      url: "/",
    });
  }

  // Student mode: the next allowance, on the day. Uses the payday toggle.
  if (allowanceOn && inWindow(allowanceOn)) {
    out.push({
      send_on: allowanceOn,
      kind: "payday",
      source: `allowance|${allowanceOn}`,
      title: "Allowance today",
      body: "Log it and set the next one",
      url: "/settings/allowance",
    });
  }

  // Utang and pautang, on the day.
  for (const p of open.filter(
    (i) => (i.kind === "utang" || i.kind === "pautang") && inWindow(i.dueOn),
  )) {
    out.push({
      send_on: p.dueOn,
      kind: "people",
      source: `people|${p.id}|${p.dueOn}`,
      title: `${p.name} today`.slice(0, 80),
      body: p.amount ? formatPeso(p.amount) : "",
      url: `/money/people/${p.id}`,
    });
  }

  const last = addDays(until, -1);
  out.push({
    send_on: last,
    kind: "nudge",
    source: `nudge|${last}`,
    title: "Open Pong",
    body: "To keep reminders coming",
    url: "/",
  });

  return out
    .map((r) => ({ ...r, title: r.title.slice(0, 80), body: r.body.slice(0, 120) }))
    .sort((a, b) => a.send_on.localeCompare(b.send_on) || a.source.localeCompare(b.source));
}
