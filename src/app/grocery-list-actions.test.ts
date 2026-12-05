import { beforeEach, describe, expect, it, vi } from "vitest";
import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { SIGNED_OUT_ERROR } from "@/lib/auth";
import { fail, fakeSupabase, type FakeSupabase } from "@/test/fake-supabase";
import {
  addListItems,
  clearTickedItems,
  removeListItem,
  saveListItem,
  tickListItem,
} from "./grocery-list-actions";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

let db: FakeSupabase;
function useDb(
  seed?: Parameters<typeof fakeSupabase>[0],
  opts?: Parameters<typeof fakeSupabase>[1],
) {
  db = fakeSupabase(seed, opts);
  vi.mocked(createClient).mockResolvedValue(db.client);
  return db;
}

const MISSING = { error: "Run Step 34 in SQL_GUIDE.md to turn on grocery lists." };

beforeEach(() => {
  vi.clearAllMocks();
  useDb({
    grocery_list_items: [
      {
        id: "l1",
        name: "Milk",
        qty: 1,
        price: null,
        must_have: true,
        ticked: false,
        product_id: "p1",
      },
      {
        id: "l2",
        name: "Chips",
        qty: 1,
        price: 180,
        must_have: false,
        ticked: true,
        product_id: null,
      },
    ],
  });
});

describe("saveListItem", () => {
  it.each<[string, object, string]>([
    ["no name", { name: "   " }, "Type what to buy."],
    ["long name", { name: "x".repeat(81) }, "Keep the name under 80 characters."],
    ["zero qty", { qty: 0 }, "Check the quantity."],
    ["huge qty", { qty: 1000 }, "Check the quantity."],
    ["negative price", { price: -1 }, "Check the price."],
  ])("refuses %s before asking the database", async (_, change, error) => {
    expect(
      await saveListItem({ name: "Eggs", qty: 1, price: null, mustHave: true, ...change }),
    ).toEqual({ error });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    useDb({}, { user: null });
    expect(await saveListItem({ name: "Eggs", qty: 1, price: null, mustHave: true })).toEqual({
      error: SIGNED_OUT_ERROR,
    });
  });

  it("adds a new item, tidying the name", async () => {
    expect(
      await saveListItem({ name: "  Eggs   x12 ", qty: 2, price: 125.004, mustHave: false }),
    ).toEqual({});
    expect(db.writes("grocery_list_items", "insert")).toEqual([
      {
        name: "Eggs x12",
        qty: 2,
        price: 125,
        must_have: false,
        ticked: false,
        product_id: null,
      },
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("changes one, keeping its product", async () => {
    expect(
      await saveListItem({ id: "l1", name: "Fresh milk", qty: 3, price: 99, mustHave: true }),
    ).toEqual({});
    expect(db.table("grocery_list_items")[0]).toMatchObject({
      name: "Fresh milk",
      qty: 3,
      price: 99,
      product_id: "p1",
    });
  });

  it("says so when the item is gone", async () => {
    expect(
      await saveListItem({ id: "nope", name: "Milk", qty: 1, price: null, mustHave: true }),
    ).toEqual({ error: "That item isn't on your list anymore." });
  });

  it("asks for Step 34 until the table is there", async () => {
    db.respond(() => fail("PGRST205", "missing"));
    expect(await saveListItem({ name: "Eggs", qty: 1, price: null, mustHave: true })).toEqual(
      MISSING,
    );
    expect(
      await saveListItem({ id: "l1", name: "Eggs", qty: 1, price: null, mustHave: true }),
    ).toEqual(MISSING);
  });

  it("says so when saving fails", async () => {
    db.respond(() => fail());
    expect(await saveListItem({ name: "Eggs", qty: 1, price: null, mustHave: true })).toEqual({
      error: "Couldn't save that. Please try again.",
    });
  });
});

describe("addListItems", () => {
  it("adds usual buys with their products", async () => {
    expect(
      await addListItems([
        { name: "Rice", qty: 1, price: null, mustHave: true, productId: "p9" },
        { name: "Eggs", qty: 1, price: null, mustHave: true },
      ]),
    ).toEqual({});
    expect(db.writes("grocery_list_items", "insert")).toEqual([
      [
        expect.objectContaining({ name: "Rice", product_id: "p9" }),
        expect.objectContaining({ name: "Eggs", product_id: null }),
      ],
    ]);
  });

  it("refuses an empty or bad batch", async () => {
    expect(await addListItems([])).toEqual({ error: "Pick what to add." });
    expect(await addListItems([{ name: "", qty: 1, price: null, mustHave: true }])).toEqual({
      error: "Type what to buy.",
    });
  });

  it("asks for Step 34 until the table is there", async () => {
    db.respond(() => fail("42P01", "missing"));
    expect(await addListItems([{ name: "Rice", qty: 1, price: null, mustHave: true }])).toEqual(
      MISSING,
    );
  });
});

describe("ticking and removing", () => {
  it("ticks an item and back", async () => {
    expect(await tickListItem("l1", true)).toEqual({});
    expect(db.table("grocery_list_items")[0].ticked).toBe(true);
    expect(await tickListItem("gone", true)).toEqual({
      error: "Couldn't save that. Please try again.",
    });
  });

  it("removes one, and says so when it's gone already", async () => {
    expect(await removeListItem("l1")).toEqual({});
    expect(await removeListItem("l1")).toEqual({
      error: "Couldn't remove that. Please try again.",
    });
  });

  it("clears every ticked item", async () => {
    expect(await clearTickedItems()).toEqual({});
    expect(db.table("grocery_list_items").map((r) => r.id)).toEqual(["l1"]);
  });

  it("asks for Step 34, and says when clearing fails", async () => {
    db.respond(() => fail("PGRST205", "missing"));
    expect(await removeListItem("l1")).toEqual(MISSING);
    expect(await tickListItem("l1", true)).toEqual(MISSING);
    expect(await clearTickedItems()).toEqual(MISSING);
    useDb();
    db.respond(() => fail());
    expect(await clearTickedItems()).toEqual({ error: "Couldn't clear those. Please try again." });
  });

  it("needs a session", async () => {
    useDb({}, { user: null });
    expect(await tickListItem("l1", true)).toEqual({ error: SIGNED_OUT_ERROR });
    expect(await removeListItem("l1")).toEqual({ error: SIGNED_OUT_ERROR });
    expect(await clearTickedItems()).toEqual({ error: SIGNED_OUT_ERROR });
    expect(await addListItems([{ name: "Rice", qty: 1, price: null, mustHave: true }])).toEqual({
      error: SIGNED_OUT_ERROR,
    });
  });
});
