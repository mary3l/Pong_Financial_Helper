"use server";

import { refresh } from "next/cache";
import { SIGNED_OUT_ERROR, signedInClient } from "@/lib/auth";
import {
  ADJUSTMENT,
  SUBCATEGORY_MAX,
  categoryInfo,
  cleanSubcategory,
  couldBeCategory,
} from "@/lib/categories";
import { budgetPeriod } from "@/lib/budget-plan";
import { isValidClock, isValidDate, today } from "@/lib/dates";
import { headsUp, type HeadsUp } from "@/lib/heads-up";
import type { Frequency } from "@/lib/schedule";
import { studentModeOf } from "@/lib/student";
import { bnplFee, buildSchedule, catchUpDue } from "@/lib/installments";
import {
  MAX_AMOUNT,
  isSpendable,
  roundCents,
  type AccountType,
  type TransactionType,
} from "@/lib/money";
import {
  billPurchase,
  creditTerms,
  knownCategory,
  savePlan,
  type Client,
} from "@/lib/server-writes";

export type TransactionInput = {
  type: TransactionType;
  amount: number;
  accountId: string;
  toAccountId: string | null;
  /** A transfer between a peso and a dollar wallet: what landed, in the destination's currency. */
  toAmount?: number | null;
  category: string | null;
  /** Typed in Add, like "Jeep" under Transpo. Empty for none. */
  subcategory?: string | null;
  note: string;
  occurredOn: string;
  /** "15:42", or empty to leave it out (the row then shows when it was logged). */
  occurredTime?: string | null;
};

export type ActionResult = {
  error?: string;
  /** A purchase on a credit line: the due date of the bill it's on now. */
  billDue?: string;
  /** A new expense: where its goal or budget stands now. */
  headsUp?: HeadsUp;
};

const NOTE_MAX = 120;

/** The row's category is built-in or really one of yours. */
async function categoryOk(
  supabase: Client,
  row: { type: TransactionType; category: string | null },
): Promise<boolean> {
  return (
    row.type === "transfer" || !row.category || knownCategory(supabase, row.type, row.category)
  );
}

function validate(input: TransactionInput) {
  const { type, accountId, occurredOn } = input;
  if (type !== "expense" && type !== "income" && type !== "transfer") {
    return { error: "Pick Expense, Income or Transfer." };
  }
  const amount = roundCents(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter an amount above 0." };
  if (amount > MAX_AMOUNT) return { error: "That amount is too big." };
  const toAmount =
    type === "transfer" && input.toAmount != null ? roundCents(Number(input.toAmount)) : null;
  if (toAmount !== null && !(Number.isFinite(toAmount) && toAmount > 0 && toAmount <= MAX_AMOUNT)) {
    return { error: "Check how much landed." };
  }
  if (typeof accountId !== "string" || !accountId) {
    return { error: type === "income" ? "Pick where the money went." : "Pick a wallet." };
  }
  const toAccountId = type === "transfer" ? input.toAccountId : null;
  if (type === "transfer" && !toAccountId) return { error: "Pick where the money goes." };
  if (toAccountId === accountId) return { error: "Pick two different wallets." };
  const category = type === "transfer" ? null : input.category;
  if (category !== null && !couldBeCategory(type, category)) return { error: "Pick a category." };
  if (type !== "transfer" && !category) return { error: "Pick a category." };
  const subcategory = category ? cleanSubcategory(input.subcategory) : null;
  if (subcategory && subcategory.length > SUBCATEGORY_MAX) {
    return { error: `Keep the subcategory to ${SUBCATEGORY_MAX} characters.` };
  }
  if (!isValidDate(occurredOn)) return { error: "Pick a date." };
  const occurredTime = input.occurredTime || null;
  if (occurredTime !== null && !isValidClock(occurredTime)) return { error: "Check the time." };
  const note = String(input.note ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (note.length > NOTE_MAX) return { error: `Keep the description to ${NOTE_MAX} characters.` };

  return {
    row: {
      type,
      amount,
      account_id: accountId,
      to_account_id: toAccountId,
      // Only between pesos and dollars, so other saves work before migration 0017.
      ...(toAmount !== null && { to_amount: toAmount }),
      category,
      subcategory,
      note: note || null,
      occurred_on: occurredOn,
      occurred_time: occurredTime,
    },
  };
}

type TxnRowInput = NonNullable<ReturnType<typeof validate>["row"]>;

/** Columns newer migrations add: subcategory (0015) and occurred_time (0014). */
const NEWER_COLUMNS = ["subcategory", "occurred_time"] as const;

/** What a save that the currency check (migration 0017) turned down says. */
function currencyError(error: { code?: string; message?: string } | null): string | null {
  if (error?.code === "PGRST204" && error.message?.includes("to_amount")) {
    return "To move money to or from a dollar wallet, run step 17 in supabase/SQL_GUIDE.md first.";
  }
  if (error?.code !== "23514") return null;
  if (error.message?.includes("pesos and dollars"))
    return "Type how much landed in the other wallet.";
  if (error.message?.includes("Dollar wallets"))
    return "Dollar wallets only move money by transfer. Pick a peso wallet.";
  return null;
}

/** The column a save failed on because its migration hasn't been run: PostgREST says PGRST204 (or 42703). */
function missingColumn(error: { code?: string; message?: string } | null) {
  if (!error || (error.code !== "PGRST204" && error.code !== "42703")) return null;
  return NEWER_COLUMNS.find((c) => error.message?.includes(c)) ?? null;
}

const MISSING_SUBCATEGORY_ERROR =
  "To save subcategories, run step 15 in supabase/SQL_GUIDE.md first. Or clear the subcategory.";

/**
 * Inserts a transaction, or updates `id`, and returns the new row's id.
 * Before migration 0014 it saves again without the time. Before 0015 it
 * does the same without the subcategory, unless one was picked.
 */
async function writeTxn(supabase: Client, row: TxnRowInput, id?: string) {
  const run = (values: Partial<TxnRowInput>) =>
    id
      ? supabase.from("transactions").update(values).eq("id", id).select("id")
      : supabase.from("transactions").insert(values).select("id");
  const values: Partial<TxnRowInput> = { ...row };
  let result = await run(values);
  for (let tries = 0; tries < NEWER_COLUMNS.length; tries++) {
    const column = missingColumn(result.error);
    if (!column || !(column in values)) break;
    if (column === "subcategory" && values.subcategory) {
      return {
        data: null,
        error: { code: "missing_subcategory", message: MISSING_SUBCATEGORY_ERROR },
      };
    }
    delete values[column];
    result = await run(values);
  }
  return result;
}

/**
 * Creates a transaction, or updates it when `id` is given. `link` is
 * "<recurring item id>|<date>" when it logs a scheduled occurrence (Add
 * income for a payday with no amount saved).
 */
export async function saveTransaction(
  input: TransactionInput,
  id?: string,
  link?: string,
): Promise<ActionResult> {
  const checked = validate(input);
  if (!checked.row) return { error: checked.error };

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  if (!(await categoryOk(supabase, checked.row))) return { error: "Pick a category." };

  // What it was before an edit, to keep its bill in step.
  const before = id
    ? (
        await supabase
          .from("transactions")
          .select("type, account_id, amount, occurred_on, split_id")
          .eq("id", id)
          .maybeSingle()
      ).data
    : null;

  // RLS and the (account, owner) foreign keys reject other people's rows.
  const { data, error } = await writeTxn(supabase, checked.row, id);
  if (error?.code === "missing_subcategory") return { error: MISSING_SUBCATEGORY_ERROR };
  const currency = currencyError(error);
  if (currency) return { error: currency };
  if (error || !data?.length) {
    return { error: "Couldn't save that. Please try again." };
  }

  if (link && !id) {
    const [itemId, dueOn] = link.split("|");
    const linked = isValidDate(dueOn)
      ? await supabase
          .from("bill_payments")
          .insert({ recurring_item_id: itemId, due_on: dueOn, transaction_id: data[0].id })
      : { error: { code: "invalid" } };
    if (linked.error) {
      // Logged already (another tab?): don't count it twice.
      await supabase.from("transactions").delete().eq("id", data[0].id);
      return {
        error:
          linked.error.code === "23505"
            ? "That's already logged."
            : "Couldn't save that. Please try again.",
      };
    }
  }

  if (id && before && !before.split_id && !(await syncBill(supabase, id, before, checked.row))) {
    refresh();
    return { error: "Saved, but couldn't update its bill. Please try again." };
  }

  // Pesos into dollars: the dollar wallet's rate becomes what you paid on average.
  const row = checked.row;
  if (!id && row.to_account_id && row.to_amount) {
    await averageRate(supabase, row.to_account_id, row.amount, row.to_amount);
  }

  // Only an edit can put a purchase on a bill (syncBill); a new one never has one.
  // The form refreshes the app itself (refreshApp) once it has closed.
  const billDue = id && row.type === "expense" ? await billDueOf(supabase, id) : null;
  if (billDue) return { billDue };
  const heads = !id && row.type === "expense" ? await headsUpFor(supabase, row) : null;
  return heads ? { headsUp: heads } : {};
}

/**
 * A new expense's goal or budget, as Insights counts it (peso wallets). Only a
 * nice-to-have: any failure, or a table not made yet, just leaves it out.
 */
async function headsUpFor(supabase: Client, row: TxnRowInput): Promise<HeadsUp | null> {
  if (!row.category) return null;
  try {
    const day = today();
    const [goalRows, budgetRow, paydayRow, claims] = await Promise.all([
      supabase
        .from("spending_goals")
        .select("id, category, subcategory, limit_amount, starts_on, ends_on")
        .eq("category", row.category)
        .gte("ends_on", day),
      supabase.from("budgets").select("amount").eq("category", row.category).maybeSingle(),
      supabase
        .from("recurring_items")
        .select("frequency, day1, day2, pay_weeks, pay_weekdays")
        .eq("kind", "payday")
        .maybeSingle(),
      supabase.auth.getClaims(),
    ]);
    const goals = (goalRows.error ? [] : goalRows.data).map((g) => ({
      id: g.id as string,
      category: g.category as string,
      subcategory: (g.subcategory as string | null) ?? null,
      limit: Number(g.limit_amount),
      startsOn: g.starts_on as string,
      endsOn: g.ends_on as string,
    }));
    const budget =
      budgetRow.error || !budgetRow.data ? null : Number(budgetRow.data.amount as number);
    if (!goals.length && budget === null) return null;

    // Student mode has no payday (it stays saved, hidden): budgets use the kinsenas.
    const { student } = studentModeOf(
      claims.data?.claims?.user_metadata as Record<string, unknown> | undefined,
    );
    const p = paydayRow.error || student ? null : paydayRow.data;
    const period = budgetPeriod(
      day,
      p
        ? {
            frequency: p.frequency as Frequency,
            day1: p.day1 as number,
            day2: (p.day2 as number | null) ?? null,
            weeks: (p.pay_weeks as number[] | null)?.length ? (p.pay_weeks as number[]) : null,
            weekdays: (p.pay_weekdays as number[] | null)?.length
              ? (p.pay_weekdays as number[])
              : null,
          }
        : null,
    );
    const from = [period.start, ...goals.map((g) => g.startsOn)].sort()[0];
    const to = [day, row.occurred_on].sort()[1];
    const [txns, usd] = await Promise.all([
      supabase
        .from("transactions")
        .select("type, amount, account_id, category, subcategory, occurred_on")
        .eq("type", "expense")
        .eq("category", row.category)
        .gte("occurred_on", from)
        .lte("occurred_on", to),
      supabase.from("accounts").select("id").eq("currency", "USD"),
    ]);
    if (txns.error) return null;
    // Goals and budgets count peso wallets only.
    const dollars = new Set((usd.error ? [] : usd.data).map((a) => a.id as string));
    if (dollars.has(row.account_id)) return null;
    return headsUp({
      buy: {
        type: row.type,
        amount: row.amount,
        category: row.category,
        subcategory: row.subcategory ?? null,
        occurredOn: row.occurred_on,
      },
      goals,
      budget,
      txns: txns.data
        .filter((t) => !dollars.has(t.account_id as string))
        .map((t) => ({
          type: t.type,
          amount: Number(t.amount),
          category: t.category as string | null,
          subcategory: (t.subcategory as string | null) ?? null,
          occurredOn: t.occurred_on as string,
        })),
      today: day,
      period,
    });
  } catch {
    return null;
  }
}

/** The due date of the next unpaid payment on the bill made from a purchase, if any. */
async function billDueOf(supabase: Client, txnId: string): Promise<string | null> {
  const { data } = await supabase
    .from("scheduled_payments")
    .select("due_on, installment_plans!inner(source_txn_id)")
    .eq("installment_plans.source_txn_id", txnId)
    .is("transfer_txn_id", null)
    .is("fee_txn_id", null)
    .order("due_on")
    .limit(1);
  return data?.[0]?.due_on ?? null;
}

/**
 * Keeps an edited purchase's bill in step, so what you owe on a credit line
 * stays on its bills. Moved onto a credit line: it goes on the bill it lands
 * on. Moved off (or no longer an expense): its bill goes, if nothing on it is
 * paid. A one-payment bill with nothing paid follows a new amount or date.
 * An installment you've started paying is left as it is (Edit plan changes it).
 * False if a write failed.
 */
async function syncBill(
  supabase: Client,
  id: string,
  before: { type: string; account_id: string; amount: number | string; occurred_on: string },
  row: TxnRowInput,
): Promise<boolean> {
  const [[line], plans] = await Promise.all([
    creditTerms(supabase, [row.account_id]),
    supabase
      .from("installment_plans")
      .select("id, account_id, months, fee_total")
      .eq("source_txn_id", id),
  ]);
  if (plans.error) return false;
  const found = plans.data[0] as
    { id: string; account_id: string; months: number; fee_total: number | string } | undefined;
  const payments = found
    ? await supabase
        .from("scheduled_payments")
        .select("id, transfer_txn_id, fee_txn_id")
        .eq("plan_id", found.id)
    : null;
  if (payments?.error) return false;
  const plan = found && { ...found, scheduled_payments: payments?.data ?? [] };
  const untouched =
    plan?.scheduled_payments.every((p) => !p.transfer_txn_id && !p.fee_txn_id) ?? false;
  const onLine = row.type === "expense" && line?.type === "credit_line";
  const now = today();
  const name = row.note || row.subcategory || categoryInfo("expense", row.category).label;
  const putOnBill = async () =>
    (await billPurchase(
      supabase,
      line!,
      { id, name, amount: row.amount, occurredOn: row.occurred_on },
      now,
    )) !== null;

  if (!plan) {
    const moved = before.type !== "expense" || before.account_id !== row.account_id;
    return onLine && moved ? putOnBill() : true;
  }
  if (!untouched) return true;
  if (!onLine || plan.account_id !== row.account_id) {
    const { error } = await supabase.from("installment_plans").delete().eq("id", plan.id);
    if (error) return false;
    return onLine ? putOnBill() : true;
  }

  const amountChanged = roundCents(Number(before.amount)) !== row.amount;
  const dateChanged = before.occurred_on !== row.occurred_on;
  if (plan.months !== 1 || Number(plan.fee_total) !== 0 || !(amountChanged || dateChanged))
    return true;
  const payment = plan.scheduled_payments[0];
  const dueOn = dateChanged
    ? catchUpDue(row.occurred_on, line!.dueDay, now, line!.cutoffDay)
    : null;
  const [p, s] = await Promise.all([
    supabase
      .from("installment_plans")
      .update({ principal: row.amount, ...(dueOn && { first_due: dueOn }) })
      .eq("id", plan.id),
    payment
      ? supabase
          .from("scheduled_payments")
          .update({
            amount: row.amount,
            principal_part: row.amount,
            ...(dueOn && { due_on: dueOn }),
          })
          .eq("id", payment.id)
          .is("transfer_txn_id", null)
      : Promise.resolve({ error: null }),
  ]);
  return !p.error && !s.error;
}

/**
 * After `pesos` bought `dollars` into a dollar wallet, sets its rate (what
 * you got US$1 for) to the average over everything in it, so the gain on the
 * dashboard stays right. Best effort: the transfer is saved either way.
 */
async function averageRate(supabase: Client, accountId: string, pesos: number, dollars: number) {
  const [account, current] = await Promise.all([
    supabase.from("accounts").select("*").eq("id", accountId).maybeSingle(),
    supabase.from("account_balances").select("balance").eq("account_id", accountId).maybeSingle(),
  ]);
  if (!account.data || account.data.currency !== "USD" || !current.data) return;
  const after = Number(current.data.balance);
  const before = after - dollars;
  const old = Number(account.data.fx_rate);
  const rate =
    before > 0 && old > 0 && after > 0 ? (before * old + pesos) / after : pesos / dollars;
  if (!(Number.isFinite(rate) && rate > 0 && rate <= 1000)) return;
  await supabase
    .from("accounts")
    .update({ fx_rate: Math.round(rate * 10000) / 10000 })
    .eq("id", accountId);
}

export type BnplPlanInput = {
  /** 1 = pay next month in full. */
  months: number;
  /** Fee or interest as a flat % of the price per month. */
  ratePerMonth: number;
  firstDue: string;
  payFromAccountId: string | null;
};

/**
 * A purchase on SPayLater or Atome: the expense on the purchase date from
 * the credit line, plus its payment plan. Deleting the expense later
 * deletes the plan too.
 */
export async function saveBnplPurchase(
  input: TransactionInput,
  plan: BnplPlanInput,
): Promise<ActionResult> {
  const checked = validate(input);
  if (!checked.row) return { error: checked.error };
  if (checked.row.type !== "expense") return { error: "Payment plans are for expenses." };
  if (!Number.isInteger(plan.months) || plan.months < 1 || plan.months > 24)
    return { error: "Pick how many months." };
  if (!(plan.ratePerMonth >= 0 && plan.ratePerMonth <= 10))
    return { error: "Check the monthly fee (0 to 10%)." };
  if (!isValidDate(plan.firstDue) || plan.firstDue < checked.row.occurred_on) {
    return { error: "The first payment can't be before the purchase." };
  }

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  if (!(await categoryOk(supabase, checked.row))) return { error: "Pick a category." };

  const ids = [checked.row.account_id, plan.payFromAccountId].filter((id): id is string =>
    Boolean(id),
  );
  const { data: accounts } = await supabase.from("accounts").select("id, type").in("id", ids);
  const typeOf = (id: string | null) =>
    accounts?.find((a) => a.id === id)?.type as AccountType | undefined;
  if (typeOf(checked.row.account_id) !== "credit_line")
    return { error: "Pick a BNPL credit line to pay with." };
  const payFrom =
    plan.payFromAccountId && isSpendable(typeOf(plan.payFromAccountId)!)
      ? plan.payFromAccountId
      : null;

  const { data: rows, error } = await writeTxn(supabase, checked.row);
  const data = rows?.[0];
  if (error?.code === "missing_subcategory") return { error: MISSING_SUBCATEGORY_ERROR };
  if (error || !data) return { error: "Couldn't save that. Please try again." };

  const amount = checked.row.amount;
  const saved = await savePlan(supabase, {
    kind: "bnpl",
    accountId: checked.row.account_id,
    name: checked.row.note ?? "Purchase",
    principal: amount,
    months: plan.months,
    payFromAccountId: payFrom,
    sourceTxnId: data.id,
    rows: buildSchedule({
      principal: amount,
      feeTotal: bnplFee(amount, plan.ratePerMonth, plan.months),
      months: plan.months,
      firstDue: plan.firstDue,
    }),
  });
  if (!saved) {
    await supabase.from("transactions").delete().eq("id", data.id);
    return { error: "Couldn't save the payment plan. Please try again." };
  }

  // The form refreshes the app itself (refreshApp) once it has closed.
  return {};
}

export type AdjustmentInput = { occurredOn: string; note: string };

/** The row for a balance adjustment of `change` (up is +), or an error. */
function adjustmentRow(change: number, input: AdjustmentInput) {
  const amount = roundCents(Math.abs(change));
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Enter an amount above ₱0." };
  if (amount > MAX_AMOUNT) return { error: "That amount is too big." };
  if (!isValidDate(input.occurredOn)) return { error: "Pick a date." };
  const note = String(input.note ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (note.length > NOTE_MAX) return { error: `Keep the note to ${NOTE_MAX} characters.` };
  return {
    row: {
      type: (change > 0 ? "income" : "expense") as TransactionType,
      amount,
      category: ADJUSTMENT,
      note: note || null,
      occurred_on: input.occurredOn,
    },
  };
}

/**
 * Sets what's really in a wallet now, logged as a balance adjustment for the
 * difference: up (income) or down (expense), never counted as either.
 */
export async function adjustBalance(
  accountId: string,
  actual: number,
  input: AdjustmentInput,
): Promise<ActionResult> {
  if (!Number.isFinite(actual) || Math.abs(actual) > MAX_AMOUNT)
    return { error: "Check the amount." };

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  const [account, current] = await Promise.all([
    supabase.from("accounts").select("type, archived").eq("id", accountId).maybeSingle(),
    supabase.from("account_balances").select("balance").eq("account_id", accountId).maybeSingle(),
  ]);
  if (account.error || current.error || !account.data || !current.data)
    return { error: "Couldn't find that wallet." };
  if (!isSpendable(account.data.type as AccountType) || account.data.archived) {
    return { error: "Only cash, bank and e-wallet balances can be adjusted." };
  }

  const change = roundCents(roundCents(actual) - Number(current.data.balance));
  if (change === 0) return { error: "That's already what's in it." };
  const checked = adjustmentRow(change, input);
  if (!checked.row) return { error: checked.error };

  const { error } = await supabase
    .from("transactions")
    .insert({ ...checked.row, account_id: accountId })
    .select("id");
  if (error) return { error: "Couldn't save that. Please try again." };

  refresh();
  return {};
}

/** Changes a balance adjustment: how much it moved the balance (up is +), its date and note. */
export async function updateAdjustment(
  id: string,
  change: number,
  input: AdjustmentInput,
): Promise<ActionResult> {
  const checked = adjustmentRow(roundCents(Number(change)), input);
  if (!checked.row) return { error: checked.error };

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  // Only ever turns an adjustment into another adjustment.
  const { data, error } = await supabase
    .from("transactions")
    .update(checked.row)
    .eq("id", id)
    .eq("category", ADJUSTMENT)
    .neq("type", "transfer")
    .select("id");
  if (error || !data?.length) return { error: "Couldn't save that. Please try again." };

  refresh();
  return {};
}

export async function deleteTransaction(id: string): Promise<ActionResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  const { data, error } = await supabase.from("transactions").delete().eq("id", id).select("id");
  if (error || !data?.length) {
    return { error: "Couldn't delete that. Please try again." };
  }

  refresh();
  return {};
}
