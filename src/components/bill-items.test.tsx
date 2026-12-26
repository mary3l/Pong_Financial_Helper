import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { payInstallments, undoInstallments } from "@/app/credit-actions";
import type { Account } from "@/lib/data";
import type { ForecastItem } from "@/lib/forecast";
import { ScrollHere, SeeBillItems } from "./bill-items";
import { LogButton } from "./log-button";
import { Toaster } from "./toast";

vi.mock("@/app/plan-actions", () => ({
  logRecurring: vi.fn(),
  logPlanned: vi.fn(),
  undoPayday: vi.fn(),
}));
vi.mock("@/app/credit-actions", () => ({
  payInstallments: vi.fn(async () => ({})),
  undoInstallments: vi.fn(async () => ({})),
}));
vi.mock("@/app/people-actions", () => ({ settlePerson: vi.fn() }));
vi.mock("@/app/transaction-actions", () => ({ deleteTransaction: vi.fn() }));

const wallet = (id: string, name: string, balance: number) =>
  ({
    id,
    name,
    type: "cash",
    balance,
    currency: "PHP",
    archived: false,
    purpose: "spending",
  }) as Account;
const accounts = [wallet("gcash", "GCash", 2500), wallet("cash", "Cash on Hand", 9000)];

const atome: ForecastItem = {
  key: "line|atome|2026-12-16",
  kind: "installment",
  flow: "out",
  id: "a",
  name: "Atome",
  amount: 7730.29,
  dueOn: "2026-12-16",
  accountId: "cash",
  category: null,
  estimate: false,
  transactionId: null,
  lenderId: "atome",
  billIds: ["a", "b", "c"],
};

beforeEach(() => vi.clearAllMocks());

async function payBill() {
  const user = userEvent.setup();
  render(
    <>
      <LogButton item={atome} accounts={accounts} />
      <Toaster />
    </>,
  );
  await user.click(screen.getByRole("button", { name: "Mark paid: Atome" }));
  const sheet = within(screen.getByRole("dialog"));
  expect(sheet.getByText(/3 items/)).toBeInTheDocument();
  expect(sheet.getByRole("radio", { name: /Cash on Hand/ })).toBeChecked();
  await user.click(sheet.getByRole("button", { name: "Mark paid · ₱7,730.29" }));
  return user;
}

describe("a credit line's bill", () => {
  it("pays every item on it from the one wallet, and Undo takes all of it back", async () => {
    const user = await payBill();
    expect(payInstallments).toHaveBeenCalledExactlyOnceWith(["a", "b", "c"], "cash");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Atome bill paid · ₱7,730.29");
    expect(status).toHaveTextContent("3 items · from Cash on Hand");

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undoInstallments).toHaveBeenCalledExactlyOnceWith(["a", "b", "c"]);
    expect(await screen.findByText("Atome bill is back to unpaid")).toBeInTheDocument();
  });

  it("stays open and says why when it couldn't be paid", async () => {
    vi.mocked(payInstallments).mockResolvedValueOnce({ error: "Couldn't save that." });
    await payBill();
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(
      "Couldn't save that.",
    );
  });

  it("undoes a paid one whole, without a single amount to edit", async () => {
    render(<LogButton item={{ ...atome, transactionId: "t1" }} accounts={accounts} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Undo Atome" }));
    expect(undoInstallments).toHaveBeenCalledExactlyOnceWith(["a", "b", "c"]);
    expect(payInstallments).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Edit amount" })).not.toBeInTheDocument();
  });

  it("says so when Undo fails", async () => {
    const user = await payBill();
    vi.mocked(undoInstallments).mockResolvedValueOnce({ error: "Couldn't undo that." });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Couldn't undo that.")).toBeInTheDocument();
  });
});

describe("SeeBillItems", () => {
  it("opens the line's bills in Money", () => {
    render(<SeeBillItems item={atome} />);
    expect(screen.getByRole("link", { name: "See 3 items on the Atome bill" })).toHaveAttribute(
      "href",
      "/money/atome#upcoming-heading",
    );
  });

  it("shows nothing for anything else", () => {
    const { container } = render(<SeeBillItems item={{ ...atome, billIds: undefined }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("ScrollHere", () => {
  it("scrolls only when the link asked for that section", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const page = (
      <>
        <h2 id="upcoming-heading">Bills</h2>
        <ScrollHere id="upcoming-heading" />
      </>
    );
    render(page).unmount();
    expect(scroll).not.toHaveBeenCalled();
    act(() => void (window.location.hash = "#upcoming-heading"));
    render(page);
    expect(scroll).toHaveBeenCalledOnce();
    window.location.hash = "";
  });
});
