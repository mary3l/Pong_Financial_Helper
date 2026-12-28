import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { movePlanned } from "@/app/plan-actions";
import { skipSaving, undoSkip } from "@/app/saving-actions";
import type { ForecastItem } from "@/lib/forecast";
import type { Fix, Shortfall } from "@/lib/shortfall";
import { FixIt } from "./fix-it";

const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ back }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/app/plan-actions", () => ({ movePlanned: vi.fn(async () => ({})) }));
vi.mock("@/app/saving-actions", () => ({
  skipSaving: vi.fn(async () => ({})),
  undoSkip: vi.fn(async () => ({})),
}));
vi.mock("@/components/log-button", () => ({ LogButton: () => <button>Add pay</button> }));

const item = (name: string, dueOn: string) => ({ name, dueOn }) as ForecastItem;
const shortfall: Shortfall = {
  amount: 1800,
  by: "2027-01-12",
  starts: "2027-01-12",
  ends: "2027-01-15",
  cause: item("Meralco", "2027-01-12"),
  lowest: -800,
  floor: 1000,
};
const base = { left: 0, next: null, perDay: 60, until: "2027-01-15" };
const move: Fix = {
  ...base,
  key: "move|shoes",
  kind: "move",
  id: "shoes",
  name: "Shoes",
  amount: 2500,
  dueOn: "2027-01-10",
  to: "2027-01-15",
};
const ask: Fix = {
  ...base,
  key: "ask|ana",
  kind: "ask",
  id: "ana",
  name: "Ana",
  amount: 2000,
  dueOn: "2027-01-02",
  to: "2027-01-12",
  perDay: 10,
};
const skip: Fix = {
  ...base,
  key: "skip|s1",
  kind: "skip",
  id: "s1",
  name: "Save → MariBank",
  amount: 1000,
  dueOn: "2026-12-30",
  to: null,
  left: 800,
  perDay: 0,
};

const props: React.ComponentProps<typeof FixIt> = {
  mode: "modal",
  today: "2027-01-04",
  shortfall,
  fixes: [move, ask, skip],
  waiting: null,
  accounts: [],
  payKnown: true,
  hasPayday: true,
  nextPayday: "2027-01-15",
  student: false,
  savings: 12000,
};
const show = (over: Partial<typeof props> = {}) => {
  const user = userEvent.setup();
  const view = render(<FixIt {...props} {...over} />);
  return {
    user,
    again: (next: Partial<typeof props>) => view.rerender(<FixIt {...props} {...next} />),
  };
};

beforeEach(() => vi.clearAllMocks());

describe("FixIt", () => {
  it("says how short you are, and what each fix does", () => {
    show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("₱1,800 short by Jan 12");
    expect(screen.getByText("Includes the ₱1,000 I always keep in your wallets.")).toBeVisible();
    const [shoes, ana, saving] = screen.getAllByRole("listitem");
    expect(within(shoes).getByText("₱2,500 · planned for Jan 10")).toBeVisible();
    expect(within(shoes).getByText("✓ Bills covered · ₱60 a day until payday")).toBeVisible();
    expect(within(ana).getByText("Owes you ₱2,000 · was due Jan 2")).toBeVisible();
    expect(
      within(ana).getByText("✓ Bills covered if paid by Jan 12 · ₱10 a day until payday"),
    ).toBeVisible();
    expect(within(ana).getByRole("link", { name: "Open Ana's page" })).toHaveAttribute(
      "href",
      "/money/people/ana",
    );
    expect(within(saving).getByText("Helps, but still ₱800 short")).toBeVisible();
    // Something covers it, so savings stay out of it.
    expect(screen.queryByText(/in savings/)).not.toBeInTheDocument();
  });

  it("moves a purchase, keeps Undo once it's covered, and puts it back", async () => {
    const { user, again } = show();
    await user.click(screen.getByRole("button", { name: "Move to Jan 15" }));
    expect(movePlanned).toHaveBeenCalledWith("shoes", "2027-01-15");
    // The refresh that follows: nothing short any more.
    again({ shortfall: null, fixes: [] });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("You're covered");
    expect(screen.getByRole("status")).toHaveTextContent("Moved Shoes to Jan 15");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(movePlanned).toHaveBeenLastCalledWith("shoes", "2027-01-10");
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("skips one payday saving, and undoes it", async () => {
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Skip Dec 30, 2026" }));
    expect(skipSaving).toHaveBeenCalledWith("s1", "2026-12-30");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undoSkip).toHaveBeenCalledWith("s1", "2026-12-30");
  });

  it("shows what went wrong, without saying it's done", async () => {
    vi.mocked(movePlanned).mockResolvedValueOnce({ error: "Couldn't save that." });
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Move to Jan 15" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save that.");
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("mentions savings only when nothing covers it, and a later shortfall when there is one", () => {
    show({ fixes: [{ ...move, next: { amount: 900, by: "2027-01-20" } }, skip] });
    expect(screen.getByText("Covers this, but then ₱900 short by Jan 20")).toBeVisible();
    expect(screen.getByText(/You also have ₱12,000 in savings/)).toBeVisible();
  });

  it("asks about pay that isn't added, or isn't known, first", () => {
    show({ waiting: item("Payday", "2026-12-30"), payKnown: false, fixes: [] });
    expect(screen.getByRole("heading", { name: "Did your pay come in?" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add pay" })).toBeVisible();
    expect(screen.getByText(/I don't know how much your pay is/)).toBeVisible();
    expect(screen.getByText(/nothing I can move for you here/)).toBeVisible();
  });

  it("says when bills can be paid but the money kept would go, and when it starts", () => {
    show({
      shortfall: { ...shortfall, lowest: 300, amount: 700, starts: "2027-01-08" },
      student: true,
      fixes: [{ ...move, perDay: 0 }],
    });
    expect(screen.getByText(/less than the ₱1,000 I always keep/)).toBeVisible();
    expect(screen.getByText("It starts Jan 8, with Meralco.")).toBeVisible();
    expect(
      screen.getByText("✓ Bills covered · nothing left to spend until your allowance"),
    ).toBeVisible();
  });

  it("closes the dialog", async () => {
    const { user } = show();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(back).toHaveBeenCalledOnce();
  });
});
