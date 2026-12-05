import { describe, expect, it } from "vitest";
import type { PriceMemory } from "@/lib/grocery";
import {
  itemPrice,
  lineCost,
  listEstimate,
  matchesScan,
  tickOnScan,
  usualBuys,
  type ListItem,
} from "@/lib/grocery-list";

const memory: PriceMemory = {
  "4800016": { name: "Milk", prices: { SM: 95, Puregold: 89 }, last: 89 },
  "4800020": { name: "Rice 5kg", prices: { SM: 1200 }, last: 1200 },
};

let n = 0;
function item(name: string, over: Partial<ListItem> = {}): ListItem {
  n += 1;
  return {
    id: `i${n}`,
    name,
    qty: 1,
    price: null,
    mustHave: true,
    ticked: false,
    productId: null,
    barcode: null,
    ...over,
  };
}

describe("itemPrice", () => {
  it("uses your price first", () => {
    expect(itemPrice(item("Milk", { price: 100, barcode: "4800016" }), memory, "SM")).toEqual({
      price: 100,
      source: "yours",
    });
  });

  it("then the remembered price at your store, then the last one anywhere", () => {
    const milk = item("Milk", { barcode: "4800016" });
    expect(itemPrice(milk, memory, "SM")).toEqual({ price: 95, source: "store" });
    expect(itemPrice(milk, memory, "Robinsons")).toEqual({ price: 89, source: "last" });
    expect(itemPrice(milk, memory, null)).toEqual({ price: 89, source: "last" });
  });

  it("has no price for something never scanned", () => {
    expect(itemPrice(item("Eggs"), memory, "SM")).toEqual({ price: null, source: null });
    expect(lineCost(item("Eggs"), memory, "SM")).toBeNull();
  });

  it("multiplies by the quantity", () => {
    expect(lineCost(item("Milk", { barcode: "4800016", qty: 3 }), memory, "SM")).toBe(285);
  });
});

describe("listEstimate", () => {
  const list = [
    item("Rice 5kg", { barcode: "4800020" }),
    item("Eggs x12", { price: 250 }),
    item("Chips", { price: 180, mustHave: false }),
    item("Ice cream", { price: 320, mustHave: false }),
  ];

  it("adds up what's still to buy and counts the unpriced", () => {
    const e = listEstimate({
      items: [...list, item("Soap"), item("Bread", { price: 60, ticked: true })],
      memory,
      store: "SM",
      left: null,
    });
    expect(e.total).toBe(1950);
    expect(e.unpriced).toBe(1);
    expect(e.over).toBe(0);
    expect(e.drop).toEqual([]);
  });

  it("drops nice-to-haves, most expensive first, until it fits (the worked example)", () => {
    const e = listEstimate({ items: list, memory, store: "SM", left: 1800 });
    expect(e.over).toBe(150);
    expect(e.drop.map((i) => i.name)).toEqual(["Ice cream"]);
    expect(e.afterDrop).toBe(1630);
    expect(e.mustOver).toBe(0);
  });

  it("says when must-haves alone are over", () => {
    const e = listEstimate({ items: list, memory, store: "SM", left: 1050 });
    expect(e.drop.map((i) => i.name)).toEqual(["Ice cream", "Chips"]);
    expect(e.afterDrop).toBe(1450);
    expect(e.mustOver).toBe(400);
  });

  it("is fine when it fits", () => {
    const e = listEstimate({ items: list, memory, store: "SM", left: 5000 });
    expect(e.over).toBe(0);
    expect(e.afterDrop).toBe(1950);
  });
});

describe("ticking on scan", () => {
  it("matches the same barcode, else the same name", () => {
    expect(matchesScan({ barcode: "1", name: "Milk" }, { barcode: "1", name: "Fresh milk" })).toBe(
      true,
    );
    expect(matchesScan({ barcode: "1", name: "Milk" }, { barcode: "2", name: "Milk" })).toBe(false);
    expect(matchesScan({ barcode: null, name: "Eggs " }, { barcode: "9", name: "eggs" })).toBe(
      true,
    );
  });

  it("ticks the first unticked match only", () => {
    const list = [
      { barcode: null, name: "Eggs", ticked: true },
      { barcode: null, name: "Eggs", ticked: false },
      { barcode: null, name: "Eggs", ticked: false },
    ];
    expect(tickOnScan(list, { barcode: null, name: "eggs" }).map((i) => i.ticked)).toEqual([
      true,
      true,
      false,
    ]);
    expect(tickOnScan(list, { barcode: null, name: "Rice" })).toBe(list);
  });
});

describe("usualBuys", () => {
  it("lists things bought at least twice, not on the list, most often first", () => {
    const bought = [
      { productId: "p1", barcode: "1", name: "Milk" },
      { productId: "p1", barcode: "1", name: "Milk" },
      { productId: "p1", barcode: "1", name: "Milk" },
      { productId: null, barcode: null, name: "Eggs" },
      { productId: null, barcode: null, name: "eggs " },
      { productId: "p2", barcode: "2", name: "Rice" },
      { productId: "p2", barcode: "2", name: "Rice" },
      { productId: "p3", barcode: "3", name: "Soap" },
    ];
    expect(
      usualBuys(bought, [{ productId: "p2", name: "Rice" }]).map((b) => [b.name, b.times]),
    ).toEqual([
      ["Milk", 3],
      ["Eggs", 2],
    ]);
    expect(usualBuys(bought, [{ productId: null, name: "Milk" }], 1).map((b) => b.name)).toEqual([
      "Eggs",
    ]);
  });
});
