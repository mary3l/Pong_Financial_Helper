"use server";

import { refresh } from "next/cache";
import { SIGNED_OUT_ERROR, signedInClient } from "@/lib/auth";
import { MAX_AMOUNT, isSpendable, roundCents, type AccountType } from "@/lib/money";
import { isSavingsWallet } from "@/lib/wallet-interest";

// Pay yourself first (migration 0032): a set amount moved into a savings
// wallet on every payday. Stored as a recurring item of kind "saving" that
// falls on your paydays (forecast.ts); Set aside logs a transfer.

export type PaydaySavingInput = {
  /** The savings wallet it goes into. */
  toAccountId: string;
  amount: number;
  /** The spending wallet it usually comes from; null: picked when you set it aside. */
  accountId: string | null;
};

export type SavingResult = { error?: string };

const FAILED = { error: "Couldn't save that. Please try again." };
const MISSING = { error: "To save every payday, run step 32 in supabase/SQL_GUIDE.md first." };
const UUID = /^[0-9a-f-]{36}$/i;

/** The kind check (23514) or the new column (42703, PGRST204) isn't there before 0032. */
const missingMigration = (error: { code?: string } | null) =>
  error?.code === "23514" || error?.code === "42703" || error?.code === "PGRST204";

/** Adds a payday saving, or changes `id`'s amount, wallet or where it comes from. */
export async function savePaydaySaving(
  input: PaydaySavingInput,
  id?: string,
): Promise<SavingResult> {
  const amount = roundCents(Number(input.amount));
  if (!(amount > 0 && amount <= MAX_AMOUNT)) return { error: "Enter an amount above ₱0." };
  if (!UUID.test(input.toAccountId)) return { error: "Pick where it goes." };
  if (input.accountId !== null && !UUID.test(input.accountId))
    return { error: "Pick where it comes from." };
  if (input.accountId === input.toAccountId)
    return { error: "Pick a spending wallet to move it from." };
  if (id !== undefined && !UUID.test(id)) return FAILED;

  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  const [payday, wallets] = await Promise.all([
    supabase.from("recurring_items").select("id").eq("kind", "payday").maybeSingle(),
    supabase
      .from("accounts")
      .select("id, name, type, purpose, currency, archived")
      .in("id", [input.toAccountId, ...(input.accountId ? [input.accountId] : [])]),
  ]);
  if (payday.error || wallets.error) return FAILED;
  if (!payday.data) return { error: "Set your payday first, so I know when to save." };
  const to = wallets.data.find((a) => a.id === input.toAccountId);
  // Your own peso savings wallet: transfers on payday are in pesos.
  if (
    !to ||
    to.archived ||
    !isSpendable(to.type as AccountType) ||
    to.currency === "USD" ||
    !isSavingsWallet(to)
  )
    return { error: "Pick one of your savings wallets." };
  const from = input.accountId ? wallets.data.find((a) => a.id === input.accountId) : null;
  if (input.accountId && (!from || from.archived || isSavingsWallet(from)))
    return { error: "Pick a spending wallet to move it from." };

  const row = {
    kind: "saving",
    name: `Save → ${to.name}`.slice(0, 60),
    amount,
    amount_varies: false,
    account_id: input.accountId,
    to_account_id: input.toAccountId,
    category: null,
    // It falls on your paydays; these only fill the schedule's checks.
    frequency: "monthly",
    day1: 1,
    day2: null,
  };
  const { data, error } = id
    ? await supabase
        .from("recurring_items")
        .update(row)
        .eq("id", id)
        .eq("kind", "saving")
        .select("id")
    : await supabase.from("recurring_items").insert(row).select("id");
  if (missingMigration(error)) return MISSING;
  if (error?.code === "23505") return { error: `${to.name} already saves every payday. Edit it.` };
  if (error || !data?.length) return FAILED;

  refresh();
  return {};
}

export async function removePaydaySaving(id: string): Promise<SavingResult> {
  if (!UUID.test(id)) return FAILED;
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { data, error } = await supabase
    .from("recurring_items")
    .delete()
    .eq("id", id)
    .eq("kind", "saving")
    .select("id");
  if (error || !data.length) return { error: "Couldn't remove that. Please try again." };
  refresh();
  return {};
}
