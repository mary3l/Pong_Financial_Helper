import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addListItems,
  clearTickedItems,
  removeListItem,
  tickListItem,
} from "@/app/grocery-list-actions";
import type { ListItem } from "@/lib/grocery-list";
import { ListView } from "./list-view";

vi.mock("@/app/grocery-list-actions", () => ({
  addListItems: vi.fn(async () => ({})),
  clearTickedItems: vi.fn(async () => ({})),
  removeListItem: vi.fn(async () => ({})),
  saveListItem: vi.fn(async () => ({})),
  tickListItem: vi.fn(async () => ({})),
}));

const item = (id: string, name: string, over: Partial<ListItem> = {}): ListItem => ({
  id,
  name,
  qty: 1,
  price: null,
  mustHave: true,
  ticked: false,
  productId: null,
  barcode: null,
  ...over,
});

const list = [
  item("l1", "Rice 5kg", { barcode: "4800020" }),
  item("l2", "Eggs x12", { price: 250 }),
  item("l3", "Chips", { price: 180, mustHave: false }),
  item("l4", "Ice cream", { price: 320, mustHave: false }),
];
const memory = { "4800020": { name: "Rice 5kg", prices: { SM: 1200 }, last: 1200 } };

beforeEach(() => vi.clearAllMocks());

describe("ListView", () => {
  it("prices the list and suggests what to drop (the worked example)", async () => {
    const user = userEvent.setup();
    render(
      <ListView
        list={list}
        usual={[]}
        memory={memory}
        store="SM"
        groceriesLeft={1800}
        onStartTrip={vi.fn()}
      />,
    );
    expect(screen.getByText("₱150 over")).toBeInTheDocument();
    expect(screen.getByText("Ice cream", { selector: "strong" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Drop it" }));
    expect(removeListItem).toHaveBeenCalledWith("l4");
  });

  it("ticks, clears ticked, adds usual buys and starts a trip with what's left", async () => {
    const user = userEvent.setup();
    const onStartTrip = vi.fn();
    render(
      <ListView
        list={[...list, item("l5", "Bread", { ticked: true })]}
        usual={[{ productId: "p1", barcode: "1", name: "Milk" }]}
        memory={memory}
        store="SM"
        groceriesLeft={null}
        onStartTrip={onStartTrip}
      />,
    );
    await user.click(screen.getByLabelText("Eggs x12 done"));
    expect(tickListItem).toHaveBeenCalledWith("l2", true);
    await user.click(screen.getByRole("button", { name: "Clear ticked (1)" }));
    expect(clearTickedItems).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Add usual buys (1)" }));
    expect(addListItems).toHaveBeenCalledWith([
      { name: "Milk", qty: 1, price: null, mustHave: true, productId: "p1" },
    ]);
    await user.click(screen.getByRole("button", { name: "Start trip with this list" }));
    expect(onStartTrip.mock.calls[0][0].map((i: ListItem) => i.id)).toEqual([
      "l1",
      "l2",
      "l3",
      "l4",
    ]);
  });

  it("asks for Step 34 until the table is there", () => {
    render(
      <ListView
        list="missing"
        usual={[]}
        memory={{}}
        store={null}
        groceriesLeft={null}
        onStartTrip={vi.fn()}
      />,
    );
    expect(screen.getByText(/Run Step 34/)).toBeInTheDocument();
  });
});
