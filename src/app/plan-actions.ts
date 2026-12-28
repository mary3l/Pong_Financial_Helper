"use server";

import { refresh } from "next/cache";
import { SIGNED_OUT_ERROR, signedInClient } from "@/lib/auth";
import { couldBeCategory } from "@/lib/categories";
import { isValidDate, today } from "@/lib/dates";
import { monthlyDates, recurringCategory, splitAmount } from "@/lib/forecast";
import { bnplFee, bnplFirstDue, buildSchedule } from "@/lib/installments";
import { MAX_AMOUNT, roundCents } from "@/lib/money";
import { payInstallments, undoInstallment } from "@/app/credit-actions";
import { deleteTransaction } from "@/app/transaction-actions";
import { FROM_PAY, knownCategory, pickWallet, type Client } from "@/lib/server-writes";

export type PlanResult = { error?: string };

const FAILED = { error: "Couldn't save that. Please try again." };

async function logTransaction(
  supabase: Client,
  {
    type,
    amount,
    accountId,
    category,
    note,
  }: {
    type: "expense" | "income";
    amount: number;
    accountId: string;
    category: string;
    note: string;
  },
): Promise<string | null> {
  const { data, error } = await supabase
    .from("transactions")
    .insert({ type, amount, account_id: accountId, category, note, occurred_on: today() })
    .select("id")
    .single();
  return error ? null : data.id;
}

/** A set-aside done: a transfer from a spending wallet into savings, today. */
async function logSetAside(
  supabase: Client,
  {
    amount,
    accountId,
    toAccountId,
    note,
  }: { amount: number; accountId: string; toAccountId: string; note: string },
): Promise<string | null> {
  const { data, error } = await supabase
    .from("transactions")
    .insert({
      type: "transfer",
      amount,
      account_id: accountId,
      to_account_id: toAccountId,
      note,
      occurred_on: today(),
    })
    .select("id")
    .single();
  return error ? null : data.id;
}

const NO_WALLET = { error: "Add a wallet first, so I know where the money goes." };
const PICK_WALLET = { error: "Pick a cash, bank or e-wallet." };

/**
 * "Pay" for a bill, or "Add income" for a payday or recurring income:
 * logs the transaction today and links it to the scheduled date. Undo
 * deletes that transaction, which un-marks the occurrence. `walletId` is the
 * wallet picked for it; without one, the item's own wallet. `amount` is what
 * actually came in or went out (a payday's real pay, a bill that varies);
 * without one, the item's saved amount.
 */
export async function logRecurring(
  recurringItemId: string,
  dueOn: string,
  walletId?: string,
  amount?: number,
  /**
   * A payday's salary loan payments (the month's last payday): paid from the
   * pay as it lands, so the wallet ends at the take-home and each loan moves on.
   */
  salaryLoanPaymentIds: string[] = [],
): Promise<PlanResult & { transactionId?: string }> {
  if (!isValidDate(dueOn)) return FAILED;
  if (amount !== undefined && !(Number.isFinite(amount) && amount > 0 && amount <= MAX_AMOUNT)) {
    return { error: "Enter an amount." };
  }
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  // "*": to_account_id is a later migration (0032).
  const { data: item } = await supabase
    .from("recurring_items")
    .select("*")
    .eq("id", recurringItemId)
    .maybeSingle();
  if (!item) return { error: "Couldn't find that item." };
  if (!item.amount && amount === undefined) return { error: "Set an amount for it first." };

  const accountId = await pickWallet(supabase, item.account_id, walletId);
  if (!accountId) return walletId ? PICK_WALLET : NO_WALLET;

  // The pay that lands is what's left after them: log what they took too, then pay each.
  const loans =
    item.kind === "payday" ? await salaryLoanPayments(supabase, salaryLoanPaymentIds) : [];
  const fromLoans = roundCents(loans.reduce((sum, p) => sum + p.amount, 0));
  if (loans.length) {
    const paid = await payInstallments(
      loans.map((p) => p.id),
      accountId,
      true,
    );
    if (paid.error) return paid;
  }

  // A payday saving moves money into savings: a transfer, never spending.
  const saving = item.kind === "saving";
  if (saving && item.to_account_id === accountId)
    return { error: "Pick a wallet to move it from, not the savings wallet itself." };
  const txnId = saving
    ? await logSetAside(supabase, {
        amount: roundCents(amount !== undefined ? amount : Number(item.amount)),
        accountId,
        toAccountId: item.to_account_id,
        note: item.name,
      })
    : await logTransaction(supabase, {
        type: item.kind === "bill" ? "expense" : "income",
        amount: roundCents((amount !== undefined ? amount : Number(item.amount)) + fromLoans),
        accountId,
        category: recurringCategory(item),
        note: item.kind === "payday" ? "Payday" : item.name,
      });
  if (!txnId) {
    for (const p of loans) await undoInstallment(p.id);
    return FAILED;
  }

  const { error } = await supabase
    .from("bill_payments")
    .insert({ recurring_item_id: recurringItemId, due_on: dueOn, transaction_id: txnId });
  if (error) {
    // Already logged (another tab?): don't leave a second transaction behind.
    await supabase.from("transactions").delete().eq("id", txnId);
    if (error.code !== "23505") return FAILED;
    refresh();
    return {};
  }
  if (item.kind === "payday" && item.amount_varies && amount !== undefined) {
    await rememberLastPay(supabase, recurringItemId, amount);
  }

  refresh();
  // A payday's message has an Undo.
  return item.kind === "payday" ? { transactionId: txnId } : {};
}

/**
 * Pay that changes each time: what just came in is the guess for the next
 * payday. Pay that Pong works out, and amounts set per payday, stay.
 */
async function rememberLastPay(supabase: Client, id: string, amount: number): Promise<void> {
  const { data: item } = await supabase
    .from("recurring_items")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!item || item.pay_amounts?.some((a: unknown) => a !== null)) return;
  const { data: pay } = await supabase.from("payroll_settings").select("*").maybeSingle();
  if (pay && !pay.varies) return;
  await supabase
    .from("recurring_items")
    .update({ amount: roundCents(amount) })
    .eq("id", id);
}

/** The unpaid payments among `ids` on loans your office takes from your pay. */
async function salaryLoanPayments(
  supabase: Client,
  ids: string[],
): Promise<{ id: string; amount: number }[]> {
  if (!ids.length) return [];
  const { data: payments } = await supabase
    .from("scheduled_payments")
    .select("id, plan_id, amount, transfer_txn_id, fee_txn_id")
    .in("id", ids);
  const unpaid = (payments ?? []).filter((p) => !p.transfer_txn_id && !p.fee_txn_id);
  if (!unpaid.length) return [];
  const { data: plans } = await supabase
    .from("installment_plans")
    .select("id, pay_by")
    .in("id", [...new Set(unpaid.map((p) => p.plan_id))]);
  const salary = new Set((plans ?? []).filter((p) => p.pay_by === "salary").map((p) => p.id));
  return unpaid
    .filter((p) => salary.has(p.plan_id))
    .map((p) => ({ id: p.id as string, amount: Number(p.amount) }));
}

/**
 * Undo a logged payday: deletes it, and un-pays the salary loan payments it
 * paid (their transfers from that wallet that day, noted "· from pay").
 */
export async function undoPayday(transactionId: string): Promise<PlanResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { data: payday } = await supabase
    .from("transactions")
    .select("account_id, occurred_on")
    .eq("id", transactionId)
    .maybeSingle();
  if (payday) {
    const { data: fromPay } = await supabase
      .from("transactions")
      .select("id")
      .eq("account_id", payday.account_id)
      .eq("occurred_on", payday.occurred_on)
      .like("note", `%${FROM_PAY}`);
    const txnIds = (fromPay ?? []).map((t) => t.id as string);
    if (txnIds.length) {
      const [byTransfer, byFee] = await Promise.all([
        supabase.from("scheduled_payments").select("id").in("transfer_txn_id", txnIds),
        supabase.from("scheduled_payments").select("id").in("fee_txn_id", txnIds),
      ]);
      const paymentIds = new Set(
        [...(byTransfer.data ?? []), ...(byFee.data ?? [])].map((p) => p.id as string),
      );
      for (const id of paymentIds) {
        const undone = await undoInstallment(id);
        if (undone.error) return undone;
      }
    }
  }
  return deleteTransaction(transactionId);
}

/** "Pay" or "Add income" for a planned item: logs it today and links the two. */
export async function logPlanned(id: string, walletId?: string): Promise<PlanResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  // "*": to_account_id is a later migration (0031).
  const { data: planned } = await supabase
    .from("planned_expenses")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!planned) return { error: "Couldn't find that planned item." };
  if (planned.transaction_id) {
    refresh();
    return {};
  }

  const accountId = await pickWallet(supabase, planned.account_id, walletId);
  if (!accountId) return walletId ? PICK_WALLET : NO_WALLET;

  // A set-aside moves money into savings: a transfer, never spending.
  const setAside = planned.type === "set_aside";
  if (setAside && !planned.to_account_id)
    return { error: "Its savings wallet is gone. Change the plan in Wishlist and pick another." };
  if (setAside && planned.to_account_id === accountId)
    return { error: "Pick a wallet to move it from, not the savings wallet itself." };
  const txnId = setAside
    ? await logSetAside(supabase, {
        amount: Number(planned.amount),
        accountId,
        toAccountId: planned.to_account_id,
        note: planned.name,
      })
    : await logTransaction(supabase, {
        type: planned.type === "income" ? "income" : "expense",
        amount: Number(planned.amount),
        accountId,
        category: planned.category,
        note: planned.name,
      });
  if (!txnId) return FAILED;

  const { error } = await supabase
    .from("planned_expenses")
    .update({ transaction_id: txnId })
    .eq("id", id)
    .is("transaction_id", null);
  if (error) {
    await supabase.from("transactions").delete().eq("id", txnId);
    return FAILED;
  }

  refresh();
  return {};
}

/**
 * Moves a planned purchase you haven't paid to another day (Fix it, when bills
 * ahead need more than you have). Undo moves it back, even to a day gone by.
 */
export async function movePlanned(id: string, dueOn: string): Promise<PlanResult> {
  if (typeof id !== "string" || !id) return { error: "Couldn't find that planned item." };
  if (!isValidDate(dueOn)) return { error: "Pick a date." };
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { data, error } = await supabase
    .from("planned_expenses")
    .update({ due_on: dueOn })
    .eq("id", id)
    .eq("type", "expense")
    .is("transaction_id", null)
    .select("id");
  if (error) return FAILED;
  if (!data.length) return { error: "That's already paid or removed. Refresh and try again." };

  refresh();
  return {};
}

export type PlannedInput = {
  name: string;
  amount: number;
  category: string;
  /** The date of the first (or only) payment. */
  first: string;
  /** 1 for one-time; more splits it into monthly payments. */
  months: number;
  /** The wallet it'll be paid from; null or missing for any. Pay starts on it. */
  accountId?: string | null;
  /**
   * Bought on a card or BNPL: the line, and its fee in % a month. Then what's
   * planned is its bills, on the line's due days with the fee in each, paid
   * from any wallet; `first` is the day you buy it.
   */
  credit?: { lineId: string; ratePerMonth: number } | null;
  /** The wishlist plan it's for (Make it real), so the payments stay linked to it. */
  wishId?: string | null;
};

/**
 * Saves planned rows, linked to their plan when there is one. Without
 * migration 0030 (no wish_id yet, 42703) they're saved unlinked.
 */
async function insertPlanned(
  supabase: Client,
  rows: Record<string, unknown>[],
  wishId: string | null | undefined,
) {
  if (!wishId) return supabase.from("planned_expenses").insert(rows);
  const linked = await supabase
    .from("planned_expenses")
    .insert(rows.map((r) => ({ ...r, wish_id: wishId })));
  return linked.error?.code === "42703" ? supabase.from("planned_expenses").insert(rows) : linked;
}

/** Planned names are up to 60 characters: "Shoes · SPayLater (2 of 3)", the name cut to fit. */
function plannedName(name: string, i: number, months: number): string {
  const suffix = months > 1 ? ` (${i + 1} of ${months})` : "";
  return name.slice(0, 60 - suffix.length).trim() + suffix;
}

/** "Add as planned expense" from Can I afford this?. */
export async function addPlannedExpense(input: PlannedInput): Promise<PlanResult> {
  const name =
    String(input.name ?? "")
      .replace(/\s+/g, " ")
      .trim() || "Planned purchase";
  const amount = roundCents(Number(input.amount));
  if (name.length > 50) return { error: "Keep the name to 50 characters." };
  if (!(amount > 0 && amount <= MAX_AMOUNT)) return { error: "Enter an amount above ₱0." };
  if (!couldBeCategory("expense", input.category)) return { error: "Pick a category." };
  if (!isValidDate(input.first) || input.first < today())
    return { error: "Pick today or a later date." };
  if (!Number.isInteger(input.months) || input.months < 1 || input.months > 24) {
    return { error: "Pick how many months." };
  }
  const credit = input.credit ?? null;
  if (credit) {
    const rate = Number(credit.ratePerMonth);
    if (!(rate >= 0 && rate <= 10)) return { error: "Check the monthly fee (0 to 10%)." };
  }

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  if (credit) {
    // "*": cutoff_day is a later migration.
    const { data: line } = await supabase
      .from("accounts")
      .select("*")
      .eq("id", credit.lineId)
      .eq("type", "credit_line")
      .eq("archived", false)
      .maybeSingle();
    if (!line) return { error: "Pick one of your cards or BNPL lines." };
    const schedule = buildSchedule({
      principal: amount,
      feeTotal: bnplFee(amount, Number(credit.ratePerMonth), input.months),
      months: input.months,
      firstDue: bnplFirstDue(input.first, line.due_day ?? null, line.cutoff_day ?? null),
    });
    const { error } = await insertPlanned(
      supabase,
      schedule.map((p, i) => ({
        name: plannedName(`${name} · ${line.name}`, i, input.months),
        amount: p.amount,
        category: input.category,
        due_on: p.dueOn,
        // Its bills are paid from whichever wallet you like.
        account_id: null,
      })),
      input.wishId,
    );
    if (error) return FAILED;
    refresh();
    return {};
  }

  // Only a peso wallet of yours: pickWallet says null for anything else.
  const accountId = input.accountId ? await pickWallet(supabase, null, input.accountId) : null;
  if (input.accountId && !accountId) return { error: "Pick one of your wallets." };

  const amounts = splitAmount(amount, input.months);
  const rows = monthlyDates(input.first, input.months).map((date, i) => ({
    name: input.months > 1 ? `${name} (${i + 1} of ${input.months})` : name,
    amount: amounts[i],
    category: input.category,
    due_on: date,
    account_id: accountId,
  }));
  const { error } = await insertPlanned(supabase, rows, input.wishId);
  if (error) return FAILED;

  refresh();
  return {};
}

/** Sets the budget per budget period (payday to payday, else kinsenas) for an expense category. */
export async function saveBudget(category: string, amount: number): Promise<PlanResult> {
  if (!couldBeCategory("expense", category)) return { error: "Pick a category." };
  const value = roundCents(Number(amount));
  if (!(value > 0 && value <= MAX_AMOUNT)) return { error: "Enter an amount above ₱0." };

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  if (!(await knownCategory(supabase, "expense", category))) return { error: "Pick a category." };

  const { error } = await supabase
    .from("budgets")
    .upsert({ category, amount: value }, { onConflict: "user_id,category" });
  if (error) return FAILED;

  refresh();
  return {};
}

/** Most lines Pong's suggestion can save at once: one per category. */
const MAX_SUGGESTED = 40;

/**
 * Saves Pong's suggested budgets (Plan › Budgets › Use these), each line as
 * saveBudget would, in one upsert. Budgets not in the list are kept as they are.
 */
export async function applySuggestedBudgets(
  lines: { category: string; amount: number }[],
): Promise<PlanResult> {
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_SUGGESTED)
    return { error: "There's nothing to save." };
  const rows: { category: string; amount: number }[] = [];
  for (const line of lines) {
    if (!couldBeCategory("expense", line?.category)) return { error: "Pick a category." };
    const value = roundCents(Number(line.amount));
    if (!(value > 0 && value <= MAX_AMOUNT)) return { error: "Enter an amount above ₱0." };
    if (rows.some((r) => r.category === line.category)) return { error: "Pick a category." };
    rows.push({ category: line.category, amount: value });
  }

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const known = await Promise.all(rows.map((r) => knownCategory(supabase, "expense", r.category)));
  if (known.includes(false)) return { error: "Pick a category." };

  const { error } = await supabase.from("budgets").upsert(rows, { onConflict: "user_id,category" });
  if (error) return FAILED;

  refresh();
  return {};
}

export async function removeBudget(id: string): Promise<PlanResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  const { data, error } = await supabase.from("budgets").delete().eq("id", id).select("id");
  if (error || !data.length) return { error: "Couldn't remove that budget. Please try again." };

  refresh();
  return {};
}
