import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ChoiceChip } from "./choice-chip";
import { ConfirmButton } from "./confirm-sheet";
import { FormDialog } from "./form-dialog";

function Form({ onClose, onRemove }: { onClose: () => void; onRemove?: () => void }) {
  const [monthly, setMonthly] = useState(true);
  const [more, setMore] = useState(false);
  const [paid, setPaid] = useState(1);
  return (
    <FormDialog title="Edit bill" onClose={onClose}>
      <label>
        Name <input defaultValue="Meralco" />
      </label>
      <ChoiceChip selected={monthly} onClick={() => setMonthly(true)}>
        Monthly
      </ChoiceChip>
      <ChoiceChip selected={!monthly} onClick={() => setMonthly(false)}>
        Once
      </ChoiceChip>
      <button onClick={() => setMore(true)}>More</button>
      {more && <input aria-label="Note" />}
      <output>{paid}</output>
      <button onClick={() => setPaid(paid + 1)}>+</button>
      {onRemove && (
        <ConfirmButton
          title="Remove Meralco?"
          message="It comes off your forecast."
          confirmLabel="Remove bill"
          onConfirm={onRemove}
        >
          Remove
        </ConfirmButton>
      )}
    </FormDialog>
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const asking = () => screen.queryByRole("alertdialog", { name: "Discard your changes?" });

function open(onRemove?: () => void) {
  const onClose = vi.fn();
  render(<Form onClose={onClose} onRemove={onRemove} />);
  return { user: userEvent.setup(), onClose };
}

describe("leaving a form", () => {
  it("just closes when nothing changed", async () => {
    const { user, onClose } = open();
    await user.click(screen.getByLabelText("Name"));
    await user.click(button("Cancel"));
    expect(asking()).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks when you typed something, and Keep editing keeps it", async () => {
    const { user, onClose } = open();
    await user.type(screen.getByLabelText("Name"), " 2");
    await user.click(button("Cancel"));
    expect(asking()).toBeInTheDocument();
    await user.click(button("Keep editing"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("Meralco 2");

    await user.click(button("Cancel"));
    await user.click(button("Discard changes"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["Once", "+"])("counts tapping %s as a change", async (name) => {
    const { user, onClose } = open();
    await user.click(button(name));
    await user.click(button("Cancel"));
    expect(asking()).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("doesn't ask once everything is back as it was, or for just opening more fields", async () => {
    const { user, onClose } = open();
    await user.click(button("Once"));
    await user.click(button("Monthly"));
    await user.click(button("More"));
    await user.click(button("Cancel"));
    expect(asking()).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("Esc and a tap outside ask too", async () => {
    const { user, onClose } = open();
    await user.type(screen.getByLabelText("Name"), "!");
    const dialog = screen.getByRole("dialog", { name: "Edit bill" });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(asking()).toBeInTheDocument();
    await user.click(button("Keep editing"));
    await user.click(dialog);
    expect(asking()).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ConfirmButton", () => {
  it("asks first, starting on Cancel, and only the red button does it", async () => {
    const onRemove = vi.fn();
    const { user, onClose } = open(onRemove);
    await user.click(button("Remove"));
    const sheet = screen.getByRole("alertdialog", { name: "Remove Meralco?" });
    expect(sheet).toHaveAccessibleDescription("It comes off your forecast.");
    expect(sheet).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).toHaveTextContent("Cancel");
    await user.keyboard("{Enter}");
    expect(onRemove).not.toHaveBeenCalled();
    expect(button("Remove")).toHaveFocus();

    await user.click(button("Remove"));
    await user.click(button("Remove bill"));
    expect(onRemove).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    // The form around it stays open: whoever removes decides when to close it.
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Esc in the sheet closes only the sheet", async () => {
    const { user, onClose } = open(vi.fn());
    await user.click(button("Remove"));
    fireEvent(screen.getByRole("alertdialog"), new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
