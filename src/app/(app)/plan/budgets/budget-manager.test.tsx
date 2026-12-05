import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BudgetManager, type BudgetHints } from "./budget-manager";

vi.mock("@/app/plan-actions", () => ({
  saveBudget: vi.fn(async () => ({})),
  removeBudget: vi.fn(async () => ({})),
}));

const hints: BudgetHints = {
  periodLabel: "Nov 30 – Dec 14",
  usual: { food: 1499.6, fun: 800 },
  spent: { food: 300 },
};

describe("BudgetManager's Add and Edit boxes", () => {
  it("shows your usual and what you've spent for the chosen category", async () => {
    const user = userEvent.setup();
    render(<BudgetManager rows={[]} view="kinsenas" byPayday hints={hints} />);
    await user.click(screen.getByRole("button", { name: "+ Add budget" }));

    await user.selectOptions(screen.getByLabelText("Category"), "food");
    expect(
      screen.getByText(
        "You usually spend ₱1,500 a pay period · ₱300 spent so far (Nov 30 – Dec 14)",
      ),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Category"), "fun");
    expect(
      screen.getByText("You usually spend ₱800 a pay period · ₱0 spent so far (Nov 30 – Dec 14)"),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Category"), "health");
    expect(
      screen.getByText(
        "Pong hasn't seen enough Health spending yet · ₱0 spent so far (Nov 30 – Dec 14)",
      ),
    ).toBeInTheDocument();
  });

  it("says a kinsenas without a payday, and shows the line when editing too", async () => {
    const user = userEvent.setup();
    render(
      <BudgetManager
        rows={[{ id: "b1", category: "food", perPeriod: 1000, limit: 1000, spent: 300 }]}
        view="kinsenas"
        hints={hints}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Edit Food budget" }));
    expect(
      screen.getByText("You usually spend ₱1,500 a kinsenas · ₱300 spent so far (Nov 30 – Dec 14)"),
    ).toBeInTheDocument();
  });
});
