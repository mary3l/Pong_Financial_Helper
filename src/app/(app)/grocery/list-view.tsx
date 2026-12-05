"use client";

import { useState, useTransition } from "react";
import {
  addListItems,
  clearTickedItems,
  removeListItem,
  saveListItem,
  tickListItem,
} from "@/app/grocery-list-actions";
import { AmountInput } from "@/components/amount-input";
import { ChoiceChip, FIELD_CLASS } from "@/components/choice-chip";
import { FormDialog } from "@/components/form-dialog";
import { Pong } from "@/components/pong";
import type { PriceMemory } from "@/lib/grocery";
import {
  itemPrice,
  lineCost,
  listEstimate,
  LIST_NAME_MAX,
  type ListItem,
} from "@/lib/grocery-list";
import { formatPeso, parseAmount } from "@/lib/money";

// Grocery › List: write it at home, see what it'll cost from the prices you
// scanned before, and what to drop if it's more than Groceries has left.

export type UsualBuy = { productId: string | null; barcode: string | null; name: string };

export function ListView({
  list,
  usual,
  memory,
  store,
  groceriesLeft,
  onStartTrip,
}: {
  list: ListItem[] | "missing";
  /** Things you often buy that aren't on the list. */
  usual: UsualBuy[];
  memory: PriceMemory;
  /** The store you went to last: prices there come first. */
  store: string | null;
  groceriesLeft: number | null;
  onStartTrip: (items: ListItem[]) => void;
}) {
  const [editing, setEditing] = useState<ListItem | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (list === "missing") {
    return (
      <div className="flex flex-col items-center gap-3 rounded-3xl bg-card px-6 py-10 text-center">
        <Pong mood="ask" size={100} decorative />
        <p className="max-w-xs text-[15px] text-muted">
          Run Step 34 in SQL_GUIDE.md to turn on grocery lists. Shop still works as before.
        </p>
      </div>
    );
  }

  const estimate = listEstimate({ items: list, memory, store, left: groceriesLeft });
  const toBuy = list.filter((i) => !i.ticked);
  const ticked = list.length - toBuy.length;

  function run(work: () => Promise<{ error?: string }>) {
    setError(null);
    startTransition(async () => {
      const result = await work();
      if (result.error) setError(result.error);
    });
  }

  function dropSuggested() {
    run(async () => {
      for (const item of estimate.drop) {
        const result = await removeListItem(item.id);
        if (result.error) return result;
      }
      return {};
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {editing && (
        <FormDialog
          title={editing === "new" ? "Add to list" : editing.name}
          onClose={() => setEditing(null)}
        >
          <ItemForm
            item={editing === "new" ? null : editing}
            memory={memory}
            store={store}
            onDone={() => setEditing(null)}
          />
        </FormDialog>
      )}

      <section
        aria-live="polite"
        className={`flex items-center gap-3 rounded-[22px] p-4 ${estimate.over > 0 ? "bg-sun-tint" : "bg-card"}`}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs font-bold text-muted uppercase">
            Estimate{store ? ` · prices from ${store}` : ""}
          </span>
          <span className="font-display text-3xl font-semibold">
            {formatPeso(estimate.total)}
            {groceriesLeft !== null && (
              <span className="text-[15px] font-bold text-muted">
                {" "}
                of {formatPeso(groceriesLeft)} left
              </span>
            )}
          </span>
          {estimate.unpriced > 0 && (
            <span className="text-[13px] text-muted">
              + {estimate.unpriced} {estimate.unpriced === 1 ? "item" : "items"} with no price yet
            </span>
          )}
          {estimate.over > 0 ? (
            <span className="font-extrabold">{formatPeso(estimate.over)} over</span>
          ) : (
            groceriesLeft !== null &&
            toBuy.length > 0 && (
              <span className="font-extrabold">
                Fits, with {formatPeso(groceriesLeft - estimate.total)} to spare
              </span>
            )
          )}
        </div>
        <Pong mood={estimate.over > 0 ? "worried" : "happy"} size={64} decorative />
      </section>

      {estimate.drop.length > 0 && (
        <div className="flex flex-col gap-2 rounded-[20px] bg-card p-4">
          <p className="text-[15px]">
            Drop <strong>{estimate.drop.map((i) => i.name).join(", ")}</strong> →{" "}
            {formatPeso(estimate.afterDrop)}
            {groceriesLeft !== null && estimate.afterDrop <= groceriesLeft
              ? `, ${formatPeso(groceriesLeft - estimate.afterDrop)} to spare.`
              : "."}
          </p>
          {estimate.mustOver > 0 && (
            <p className="text-sm font-bold text-coral-text">
              Must-haves alone are {formatPeso(estimate.mustOver)} over.
            </p>
          )}
          <button
            type="button"
            onClick={dropSuggested}
            disabled={pending}
            className="h-11 self-start rounded-[14px] bg-sun px-5 font-extrabold text-ink disabled:opacity-60"
          >
            {estimate.drop.length === 1 ? "Drop it" : "Drop them"}
          </button>
        </div>
      )}
      {estimate.drop.length === 0 && estimate.mustOver > 0 && (
        <p className="rounded-[20px] bg-card p-4 text-sm font-bold text-coral-text">
          Must-haves alone are {formatPeso(estimate.mustOver)} over. Mark some Nice to have, or
          lower the quantities.
        </p>
      )}

      {list.length ? (
        <ul className="flex flex-col rounded-[20px] bg-card px-4 py-1.5">
          {list.map((item) => {
            const cost = lineCost(item, memory, store);
            return (
              <li
                key={item.id}
                className="flex items-center gap-3 border-b border-line-soft py-2.5 last:border-0"
              >
                <input
                  type="checkbox"
                  checked={item.ticked}
                  aria-label={`${item.name} done`}
                  disabled={pending}
                  onChange={(e) => run(() => tickListItem(item.id, e.target.checked))}
                  className="h-6 w-6 shrink-0 accent-sea"
                />
                <button
                  type="button"
                  onClick={() => setEditing(item)}
                  className="flex min-w-0 flex-1 flex-col text-left"
                >
                  <span
                    className={`truncate font-bold ${item.ticked ? "text-muted line-through" : ""}`}
                  >
                    {item.name}
                    {item.qty !== 1 && ` × ${item.qty}`}
                  </span>
                  <span className="text-[13px] text-muted">
                    {item.mustHave ? "Must-have" : "Nice to have"}
                  </span>
                </button>
                <span className="text-right text-[15px] font-bold">
                  {cost === null ? <span className="text-muted">no price</span> : formatPeso(cost)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-3xl bg-card px-6 py-8 text-center">
          <Pong mood="listen" size={90} decorative />
          <p className="max-w-xs text-[15px] text-muted">
            Write what you need before you go. I&apos;ll price it from what you&apos;ve scanned and
            tell you if it fits your Groceries budget.
          </p>
        </div>
      )}

      <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
        {error}
      </p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setEditing("new")}
          className="h-[52px] flex-1 rounded-[20px] border-2 border-dashed border-line font-extrabold text-ink hover:bg-card"
        >
          + Add item
        </button>
        {usual.length > 0 && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() =>
                addListItems(
                  usual.map((u) => ({
                    name: u.name,
                    qty: 1,
                    price: null,
                    mustHave: true,
                    productId: u.productId,
                  })),
                ),
              )
            }
            className="h-[52px] rounded-[20px] bg-card px-4 font-extrabold text-sea-dark disabled:opacity-60"
          >
            Add usual buys ({usual.length})
          </button>
        )}
        {ticked > 0 && (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(clearTickedItems)}
            className="h-[52px] rounded-[20px] px-4 font-extrabold text-muted hover:bg-card disabled:opacity-60"
          >
            Clear ticked ({ticked})
          </button>
        )}
      </div>

      {toBuy.length > 0 && (
        <button
          type="button"
          onClick={() => onStartTrip(toBuy)}
          className="h-14 rounded-[20px] bg-sun text-lg font-extrabold text-ink"
        >
          Start trip with this list
        </button>
      )}
    </div>
  );
}

function ItemForm({
  item,
  memory,
  store,
  onDone,
}: {
  item: ListItem | null;
  memory: PriceMemory;
  store: string | null;
  onDone: () => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [qty, setQty] = useState(String(item?.qty ?? 1));
  const [price, setPrice] = useState(item?.price != null ? String(item.price) : "");
  const [mustHave, setMustHave] = useState(item?.mustHave ?? true);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const remembered = item && item.price === null ? itemPrice(item, memory, store) : null;

  function save(e: React.FormEvent) {
    e.preventDefault();
    const q = Number(qty);
    const p = price.trim() ? parseAmount(price) : null;
    if (!name.trim()) return setError("Type what to buy.");
    if (!(q > 0)) return setError("Check the quantity.");
    if (p !== null && !(p >= 0)) return setError("Check the price, or leave it blank.");
    startTransition(async () => {
      const result = await saveListItem({
        id: item?.id,
        name,
        qty: q,
        price: p,
        mustHave,
        ticked: item?.ticked ?? false,
      });
      if (result.error) setError(result.error);
      else onDone();
    });
  }

  function remove() {
    if (!item) return;
    if (!confirmRemove) return setConfirmRemove(true);
    startTransition(async () => {
      const result = await removeListItem(item.id);
      if (result.error) setError(result.error);
      else onDone();
    });
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor="list-name" className="text-sm font-bold">
          What to buy
        </label>
        <input
          id="list-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={LIST_NAME_MAX}
          placeholder="e.g. Rice 5kg"
          required
          className={FIELD_CLASS}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="list-qty" className="text-sm font-bold">
            How many
          </label>
          <input
            id="list-qty"
            type="number"
            inputMode="decimal"
            min="0.01"
            max="999"
            step="any"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className={FIELD_CLASS}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="list-price" className="text-sm font-bold">
            Price each
          </label>
          <AmountInput
            id="list-price"
            value={price}
            onChange={setPrice}
            placeholder={remembered?.price != null ? String(remembered.price) : "Optional"}
            className={`${FIELD_CLASS} w-full text-right`}
          />
        </div>
      </div>
      {remembered?.price != null && (
        <p className="-mt-1 text-xs text-muted">
          Blank uses the {formatPeso(remembered.price)} I remember
          {remembered.source === "store" && store ? ` from ${store}` : ""}.
        </p>
      )}
      <div role="group" aria-label="How much you need it" className="flex gap-2">
        <ChoiceChip selected={mustHave} onClick={() => setMustHave(true)}>
          Must-have
        </ChoiceChip>
        <ChoiceChip selected={!mustHave} onClick={() => setMustHave(false)}>
          Nice to have
        </ChoiceChip>
      </div>
      <p role="alert" className="text-sm font-bold text-coral-text empty:hidden">
        {error}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={pending}
          className="h-11 rounded-[14px] bg-sun px-5 font-extrabold text-ink disabled:opacity-60"
        >
          {pending ? "Saving…" : item ? "Update" : "Add"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="h-11 rounded-[14px] px-4 font-extrabold text-ink hover:bg-card"
        >
          Cancel
        </button>
        {item && (
          <button
            type="button"
            onClick={remove}
            disabled={pending}
            className={`ml-auto h-11 rounded-[14px] px-4 font-extrabold ${confirmRemove ? "bg-coral text-white" : "text-coral-text hover:bg-coral-tint"}`}
          >
            {confirmRemove ? "Tap again to remove" : "Remove"}
          </button>
        )}
      </div>
    </form>
  );
}
