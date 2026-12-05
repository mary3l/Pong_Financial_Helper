import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { planToday } from "@/lib/payment-plan";
import { planRulesFor } from "@/lib/student";
import { SafeToSpendCard, pongSays } from "./safe-to-spend-card";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Thursday, Dec 3 2026. Next allowance on the 10th.
const today = "2026-12-03";
const mode = { student: true, nextAllowanceOn: "2026-12-10" };
const day = planToday({
  inWallets: 3000,
  cash: 0,
  items: [],
  today,
  rules: planRulesFor(mode, today),
});

describe("SafeToSpendCard in student mode", () => {
  it("shows the next allowance, linked to change it, and the ₱500 kept", () => {
    render(
      <SafeToSpendCard
        day={day}
        pong={{ mood: "peek", message: "" }}
        limitLeft={0}
        setAside={0}
        today={today}
        student
        nextAllowance="2026-12-10"
      />,
    );
    expect(screen.getByRole("link", { name: /Next allowance · Dec 10/ })).toHaveAttribute(
      "href",
      "/settings/allowance",
    );
    expect(screen.getByText("Always keep").nextElementSibling).toHaveTextContent("₱500");
    expect(screen.getByText(/until your allowance on Dec 10 counts/)).toBeInTheDocument();
  });
});

describe("pongSays", () => {
  it("asks a student for the next allowance instead of payday", () => {
    expect(
      pongSays(day, { hasWallets: true, hasPayday: false, student: true, nextAllowance: null }),
    ).toEqual({
      mood: "listen",
      message: "When's your next allowance?",
      link: { href: "/settings/allowance", label: "Set next allowance" },
    });
  });

  it("doesn't ask a student about payday", () => {
    const line = pongSays(day, {
      hasWallets: true,
      hasPayday: false,
      student: true,
      nextAllowance: "2026-12-10",
    });
    expect(line.link?.href).not.toBe("/settings/payday");
  });

  it("still asks a worker for payday", () => {
    expect(pongSays(day, { hasWallets: true, hasPayday: false }).link?.href).toBe(
      "/settings/payday",
    );
  });
});
