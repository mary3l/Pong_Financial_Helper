import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "./confirm-sheet";
import { FormDialog } from "./form-dialog";

const locked = () => document.documentElement.style.overflow === "hidden";

describe("sheets on top of each other", () => {
  it("lets the page scroll again when both close at once", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <FormDialog title="Shawarma" cancelLabel="Close" onClose={vi.fn()}>
        <ConfirmButton title="Delete?" message="" confirmLabel="Delete" onConfirm={vi.fn()}>
          Remove
        </ConfirmButton>
      </FormDialog>,
    );
    expect(locked()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    unmount();
    expect(locked()).toBe(false);
  });

  it("stays locked while the one underneath is open", async () => {
    const user = userEvent.setup();
    render(
      <FormDialog title="Shawarma" cancelLabel="Close" onClose={vi.fn()}>
        <ConfirmButton title="Delete?" message="" confirmLabel="Delete" onConfirm={vi.fn()}>
          Remove
        </ConfirmButton>
      </FormDialog>,
    );
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(locked()).toBe(true);
  });
});
