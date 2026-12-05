import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setEmployment, savePayrollSettings } from "@/app/payroll-actions";
import { setStudentMode, startAsStudent } from "@/app/student-actions";
import { PayStep } from "./pay-step";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/payroll-actions", () => ({
  savePayrollSettings: vi.fn(async () => ({})),
  setEmployment: vi.fn(async () => ({})),
}));
vi.mock("@/app/student-actions", () => ({
  setStudentMode: vi.fn(async () => ({})),
  startAsStudent: vi.fn(async () => ({})),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const today = "2026-12-03";
const next = { employee: "/setup/deductions", other: "/setup/credit" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PayStep: working or student", () => {
  it("starts on Working, with the pay questions", () => {
    render(<PayStep today={today} next={next} />);
    expect(screen.getByRole("button", { name: "Working" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("How do you earn?")).toBeInTheDocument();
    expect(screen.queryByLabelText("Next allowance")).not.toBeInTheDocument();
  });

  it("asks a student only for the next allowance, then goes on to what they owe", async () => {
    const user = userEvent.setup();
    render(<PayStep today={today} next={next} />);
    await user.click(screen.getByRole("button", { name: "Student" }));
    expect(screen.queryByText("How do you earn?")).not.toBeInTheDocument();
    expect(screen.queryByText(/gross pay/i)).not.toBeInTheDocument();

    const date = screen.getByLabelText("Next allowance");
    await user.type(date, "2026-12-10");
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(startAsStudent).toHaveBeenCalledWith("2026-12-10");
    expect(push).toHaveBeenCalledWith("/setup/credit");
    expect(savePayrollSettings).not.toHaveBeenCalled();
  });

  it("lets a student leave the date blank", async () => {
    const user = userEvent.setup();
    render(<PayStep today={today} next={next} />);
    await user.click(screen.getByRole("button", { name: "Student" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(startAsStudent).toHaveBeenCalledWith(null);
  });

  it("keeps the choice you made, coming back to this step", () => {
    render(
      <PayStep
        today={today}
        next={next}
        student={{ student: true, nextAllowanceOn: "2026-12-10" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Student" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Next allowance")).toHaveValue("2026-12-10");
  });

  it("turns student mode off when you switch back to Working", async () => {
    const user = userEvent.setup();
    render(
      <PayStep today={today} next={next} student={{ student: true, nextAllowanceOn: null }} />,
    );
    await user.click(screen.getByRole("button", { name: "Working" }));
    await user.click(screen.getByRole("button", { name: "No regular pay" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(setStudentMode).toHaveBeenCalledWith(false);
    expect(setEmployment).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/setup/credit");
  });
});
