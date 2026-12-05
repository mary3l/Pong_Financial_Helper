"use server";

import { refresh } from "next/cache";
import { SIGNED_OUT_ERROR, signedInClient } from "@/lib/auth";
import { LIST_NAME_MAX, LIST_QTY_MAX } from "@/lib/grocery-list";
import { MAX_AMOUNT, roundCents } from "@/lib/money";

// Grocery › List (0034_grocery_list.sql): add, change, tick and remove the
// things you plan to buy.

export type ListResult = { error?: string };

export type ListItemInput = {
  /** Omit to add a new item. */
  id?: string;
  name: string;
  qty: number;
  /** Null lets Pong use the price it remembers. */
  price: number | null;
  mustHave: boolean;
  ticked?: boolean;
  /** The scanned product it is (from "Add usual buys"), if any. */
  productId?: string | null;
};

const FAILED = { error: "Couldn't save that. Please try again." };
const MISSING = { error: "Run Step 34 in SQL_GUIDE.md to turn on grocery lists." };
const MAX_BATCH = 50;

function isMissing(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

type Row = {
  name: string;
  qty: number;
  price: number | null;
  must_have: boolean;
  ticked: boolean;
  product_id: string | null;
};

function check(input: ListItemInput): Row | string {
  const name = String(input?.name ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) return "Type what to buy.";
  if (name.length > LIST_NAME_MAX) return `Keep the name under ${LIST_NAME_MAX} characters.`;
  const qty = roundCents(Number(input.qty));
  if (!(qty > 0 && qty <= LIST_QTY_MAX)) return "Check the quantity.";
  let price: number | null = null;
  if (input.price !== null && input.price !== undefined) {
    price = roundCents(Number(input.price));
    if (!(price >= 0 && price <= MAX_AMOUNT)) return "Check the price.";
  }
  return {
    name,
    qty,
    price,
    must_have: input.mustHave !== false,
    ticked: input.ticked === true,
    product_id: typeof input.productId === "string" && input.productId ? input.productId : null,
  };
}

/** Adds an item, or changes one (name, quantity, price, Must-have, ticked). */
export async function saveListItem(input: ListItemInput): Promise<ListResult> {
  const row = check(input);
  if (typeof row === "string") return { error: row };
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };

  if (input.id) {
    // Editing keeps the product link it was added with.
    const { name, qty, price, must_have, ticked } = row;
    const { data, error } = await supabase
      .from("grocery_list_items")
      .update({ name, qty, price, must_have, ticked })
      .eq("id", input.id)
      .select("id");
    if (isMissing(error)) return MISSING;
    if (error) return FAILED;
    if (!data.length) return { error: "That item isn't on your list anymore." };
  } else {
    const { error } = await supabase.from("grocery_list_items").insert(row);
    if (isMissing(error)) return MISSING;
    if (error) return FAILED;
  }
  refresh();
  return {};
}

/** Adds several at once ("Add usual buys"). */
export async function addListItems(inputs: ListItemInput[]): Promise<ListResult> {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > MAX_BATCH)
    return { error: "Pick what to add." };
  const rows: Row[] = [];
  for (const input of inputs) {
    const row = check(input);
    if (typeof row === "string") return { error: row };
    rows.push(row);
  }
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { error } = await supabase.from("grocery_list_items").insert(rows);
  if (isMissing(error)) return MISSING;
  if (error) return FAILED;
  refresh();
  return {};
}

/** Ticks an item off, or back on. */
export async function tickListItem(id: string, ticked: boolean): Promise<ListResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { data, error } = await supabase
    .from("grocery_list_items")
    .update({ ticked: Boolean(ticked) })
    .eq("id", id)
    .select("id");
  if (isMissing(error)) return MISSING;
  if (error || !data.length) return FAILED;
  refresh();
  return {};
}

export async function removeListItem(id: string): Promise<ListResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { data, error } = await supabase
    .from("grocery_list_items")
    .delete()
    .eq("id", id)
    .select("id");
  if (isMissing(error)) return MISSING;
  if (error || !data.length) return { error: "Couldn't remove that. Please try again." };
  refresh();
  return {};
}

/** Clear ticked: takes every ticked item off the list. */
export async function clearTickedItems(): Promise<ListResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { error } = await supabase.from("grocery_list_items").delete().eq("ticked", true);
  if (isMissing(error)) return MISSING;
  if (error) return { error: "Couldn't clear those. Please try again." };
  refresh();
  return {};
}
