import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applySuggestedBudgets } from "@/app/plan-actions";
import { suggestBudgets } from "@/lib/budget-plan";
import { SuggestionCard } from "./suggestion-card";

vi.mock("@/app/plan-actions", () => ({ applySuggestedBudgets: vi.fn(async () => ({})) }));

const suggestion = suggestBudgets({
  pool: 9750,
  usual: new Map([
    ["groceries", 4000],
    ["food", 3000],
    ["transport", 1500],
    ["fun", 1500],
    ["shopping", 1000],
  ]),
  budgets: [],
})!;
const labels = {
  groceries: "Groceries",
  food: "Food",
  transport: "Transport",
  fun: "Fun",
  shopping: "Shopping",
};

function card() {
  return render(
    <SuggestionCard
      periodStart="2026-12-15"
      periodLabel="Dec 15 – 29"
      suggestion={suggestion}
      labels={labels}
      why="Fun and Shopping were cut so your bills are covered until Dec 29."
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("SuggestionCard", () => {
  it("shows the split and saves it all with Use these", async () => {
    const user = userEvent.setup();
    card();
    expect(screen.getByRole("heading", { name: /Pong's suggestion ₱9,750/ })).toBeInTheDocument();
    expect(screen.getAllByText("−50%")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Use these" }));
    expect(applySuggestedBudgets).toHaveBeenCalledWith([
      { category: "groceries", amount: 4000 },
      { category: "food", amount: 3000 },
      { category: "transport", amount: 1500 },
      { category: "fun", amount: 750 },
      { category: "shopping", amount: 500 },
    ]);
  });

  it("lets you change a line first, and warns when it's more than the plan has", async () => {
    const user = userEvent.setup();
    card();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const fun = screen.getByLabelText("Fun budget");
    await user.clear(fun);
    await user.type(fun, "1000");
    expect(screen.getByText(/₱250 more than your plan has/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save these" }));
    expect(vi.mocked(applySuggestedBudgets).mock.calls[0][0]).toContainEqual({
      category: "fun",
      amount: 1000,
    });
  });

  it("stays hidden for the period once dismissed", async () => {
    const user = userEvent.setup();
    const { unmount } = card();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    unmount();
    card();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });
});
