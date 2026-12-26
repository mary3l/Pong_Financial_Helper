import { sortItems, type ForecastItem } from "@/lib/forecast";
import { roundCents } from "@/lib/money";

// One row per bill: what's due on a credit line (Atome, SPayLater, a credit
// card) the same day is one bill, however many purchases are on it. Lists
// outside Money show that bill; what's on it is only on the line's own page.
// Pure, so it's easy to test.

type Line = { id: string; name: string; type: string };

/** The section of a credit line's page that lists what's on each bill. */
export const BILL_ITEMS_ID = "upcoming-heading";

/** Where a bill's items are: the line's page, at Bills by due date. */
export function billHref(lenderId: string): string {
  return `/money/${lenderId}#${BILL_ITEMS_ID}`;
}

/**
 * The items with each credit line's installments as one bill per due date,
 * named after the line, for the same total. What's paid is its own row, per
 * day it was paid, so its undo covers only that. Loans, and what you plan to
 * buy on a line but haven't yet (nothing to pay), stay as they are.
 */
export function asLineBills(items: ForecastItem[], accounts: Line[]): ForecastItem[] {
  const names = new Map(
    accounts.filter((a) => a.type === "credit_line").map((a) => [a.id, a.name]),
  );
  const bills = new Map<string, ForecastItem[]>();
  const rest: ForecastItem[] = [];
  for (const i of items) {
    if (i.kind !== "installment" || !i.lenderId || !names.has(i.lenderId)) {
      rest.push(i);
      continue;
    }
    const paid = i.transactionId ? `|paid|${i.paidOn ?? ""}` : "";
    const key = `line|${i.lenderId}|${i.dueOn}${paid}`;
    bills.set(key, [...(bills.get(key) ?? []), i]);
  }
  if (!bills.size) return items;
  return sortItems([
    ...rest,
    ...[...bills].map(([key, on]) => ({ ...oneBill(on, names.get(on[0].lenderId!)!), key })),
  ]);
}

/** Payments due together as the one bill they make, called `name`: Pay pays all of them from one wallet. */
export function oneBill(on: ForecastItem[], name: string): ForecastItem {
  const [first] = on;
  const fee = roundCents(on.reduce((sum, i) => sum + (i.fee ?? 0), 0));
  return {
    key: first.key,
    kind: "installment",
    flow: "out",
    id: first.id,
    name,
    amount: roundCents(on.reduce((sum, i) => sum + (i.amount ?? 0), 0)),
    dueOn: first.dueOn,
    accountId: usualWallet(on),
    category: null,
    estimate: false,
    transactionId: first.transactionId,
    ...(first.paidOn ? { paidOn: first.paidOn } : {}),
    lenderId: first.lenderId,
    billIds: on.map((i) => i.id),
    ...(fee ? { fee } : {}),
  };
}

/** The wallet most of the bill is set to be paid from: a whole bill is paid from one. */
function usualWallet(items: ForecastItem[]): string | null {
  const totals = new Map<string, number>();
  for (const i of items)
    if (i.accountId) totals.set(i.accountId, (totals.get(i.accountId) ?? 0) + (i.amount ?? 0));
  return [...totals].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** How long a bill you paid keeps its Undo on the line's page. */
export const UNDO_BILL_DAYS = 7;

type PaidPayment = { id: string; dueOn: string; amount: number; transactionId: string | null };

export type PaidBill = { dueOn: string; paidOn: string; ids: string[]; total: number };

/**
 * The bill you paid last, if that was since `since`: what was due the same
 * day and paid the same day. Items paid on another day aren't in it, so Undo
 * leaves them alone.
 */
export function lastPaidBill(
  payments: PaidPayment[],
  paidDates: Map<string, string>,
  since: string,
): PaidBill | null {
  const paid = payments.flatMap((p) => {
    const paidOn = p.transactionId ? paidDates.get(p.transactionId) : undefined;
    return paidOn && paidOn >= since ? [{ ...p, paidOn }] : [];
  });
  if (!paid.length) return null;
  const last = paid.reduce((a, b) =>
    b.paidOn > a.paidOn || (b.paidOn === a.paidOn && b.dueOn > a.dueOn) ? b : a,
  );
  const on = paid.filter((p) => p.paidOn === last.paidOn && p.dueOn === last.dueOn);
  return {
    dueOn: last.dueOn,
    paidOn: last.paidOn,
    ids: on.map((p) => p.id),
    total: roundCents(on.reduce((sum, p) => sum + p.amount, 0)),
  };
}
