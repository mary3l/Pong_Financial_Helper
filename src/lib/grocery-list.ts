import type { PriceMemory } from "@/lib/grocery";
import { roundCents } from "@/lib/money";

// Grocery › List (0034_grocery_list.sql): the things you plan to buy, priced
// from what you've scanned before and checked against what's left in your
// groceries budget. Pure, so it's easy to test.

export type ListItem = {
  id: string;
  name: string;
  qty: number;
  /** Your own price; null lets Pong use the remembered one. */
  price: number | null;
  mustHave: boolean;
  ticked: boolean;
  productId: string | null;
  /** The product's barcode, when it's a scanned one. */
  barcode: string | null;
};

export const LIST_NAME_MAX = 80;
export const LIST_QTY_MAX = 999;

export type ItemPrice = {
  price: number | null;
  /** Yours, at the store you go to, or the last one seen anywhere. */
  source: "yours" | "store" | "last" | null;
};

/** Your price, else the remembered price at `store`, else the last one seen anywhere. */
export function itemPrice(item: ListItem, memory: PriceMemory, store: string | null): ItemPrice {
  if (item.price !== null) return { price: item.price, source: "yours" };
  const known = item.barcode ? memory[item.barcode] : undefined;
  if (!known) return { price: null, source: null };
  const here = store ? known.prices[store] : undefined;
  return here !== undefined
    ? { price: here, source: "store" }
    : { price: known.last, source: "last" };
}

/** What a line costs: its price times the quantity, or null with no price. */
export function lineCost(item: ListItem, memory: PriceMemory, store: string | null): number | null {
  const { price } = itemPrice(item, memory, store);
  return price === null ? null : roundCents(price * item.qty);
}

export type ListEstimate = {
  /** The priced items still to buy, added up. */
  total: number;
  /** Items still to buy that have no price yet (not in the total). */
  unpriced: number;
  /** Groceries left this period; null with no groceries budget. */
  left: number | null;
  /** total − left when it's more, else 0. */
  over: number;
  /** Nice-to-haves to drop, most expensive first, until it fits. */
  drop: ListItem[];
  /** The total once they're dropped. */
  afterDrop: number;
  /** Must-haves alone are over by this much (0 when they fit). */
  mustOver: number;
};

/**
 * The list against your groceries budget. Ticked items are done (bought, or
 * already at home), so they don't count. When it's over, Pong drops
 * nice-to-haves, the most expensive line first, until it fits; if even the
 * must-haves alone are over, it says by how much.
 */
export function listEstimate({
  items,
  memory,
  store,
  left,
}: {
  items: ListItem[];
  memory: PriceMemory;
  store: string | null;
  left: number | null;
}): ListEstimate {
  const toBuy = items.filter((i) => !i.ticked);
  const costs = toBuy.map((i) => ({ item: i, cost: lineCost(i, memory, store) }));
  const total = roundCents(costs.reduce((sum, c) => sum + (c.cost ?? 0), 0));
  const unpriced = costs.filter((c) => c.cost === null).length;
  const base = { total, unpriced, left, drop: [], afterDrop: total, over: 0, mustOver: 0 };
  if (left === null || total <= left) return base;

  const mustTotal = roundCents(
    costs.filter((c) => c.item.mustHave).reduce((sum, c) => sum + (c.cost ?? 0), 0),
  );
  const nice = costs
    .filter((c) => !c.item.mustHave && c.cost !== null && c.cost > 0)
    .sort((a, b) => b.cost! - a.cost!);
  const drop: ListItem[] = [];
  let afterDrop = total;
  for (const c of nice) {
    if (afterDrop <= left) break;
    drop.push(c.item);
    afterDrop = roundCents(afterDrop - c.cost!);
  }
  return {
    ...base,
    over: roundCents(total - left),
    drop,
    afterDrop,
    mustOver: mustTotal > left ? roundCents(mustTotal - left) : 0,
  };
}

/** Does a scanned item tick this list item? The same product, else the same name. */
export function matchesScan(
  item: Pick<ListItem, "barcode" | "name">,
  scan: { barcode: string | null; name: string },
): boolean {
  if (item.barcode && scan.barcode) return item.barcode === scan.barcode;
  return item.name.trim().toLowerCase() === scan.name.trim().toLowerCase();
}

/** The first unticked item a scan ticks, if any. */
export function tickOnScan<T extends Pick<ListItem, "barcode" | "name"> & { ticked: boolean }>(
  list: T[],
  scan: { barcode: string | null; name: string },
): T[] {
  const i = list.findIndex((item) => !item.ticked && matchesScan(item, scan));
  return i < 0 ? list : list.map((item, j) => (j === i ? { ...item, ticked: true } : item));
}

/**
 * Things you often buy that aren't on the list yet, most often first: from
 * your past trips' items (newest first), by product, else by name.
 */
export function usualBuys(
  bought: { productId: string | null; barcode: string | null; name: string }[],
  list: Pick<ListItem, "productId" | "name">[],
  max = 8,
): { productId: string | null; barcode: string | null; name: string; times: number }[] {
  const onList = new Set(list.map((i) => i.productId ?? `name:${i.name.trim().toLowerCase()}`));
  const counts = new Map<
    string,
    { productId: string | null; barcode: string | null; name: string; times: number }
  >();
  for (const b of bought) {
    const key = b.productId ?? `name:${b.name.trim().toLowerCase()}`;
    if (onList.has(key) || onList.has(`name:${b.name.trim().toLowerCase()}`)) continue;
    const seen = counts.get(key);
    if (seen) seen.times += 1;
    else counts.set(key, { ...b, name: b.name.trim(), times: 1 });
  }
  return [...counts.values()]
    .filter((c) => c.times >= 2)
    .sort((a, b) => b.times - a.times)
    .slice(0, max);
}
