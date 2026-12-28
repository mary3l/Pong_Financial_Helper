import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ForecastItem } from "@/lib/forecast";
import { planToday, WORKER_RULES, type PlanToday } from "@/lib/payment-plan";
import { findShortfall } from "@/lib/shortfall";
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

describe("SafeToSpendCard", () => {
  const cap = {
    due: "2026-12-16",
    from: "2026-11-24",
    until: "2026-12-24",
    days: 30,
    hold: 0,
    cap: 1200,
  };
  const caps = [
    { ...cap, lineId: "a", name: "Atome", used: 300, left: 900 },
    { ...cap, lineId: "s", name: "SPayLater", used: 1000, left: 0 },
  ];
  const show = (over: Partial<PlanToday>) =>
    render(
      <SafeToSpendCard
        day={{ ...day, ...over }}
        pong={{ mood: "peek", message: "" }}
        limitLeft={5481.71}
        setAside={0}
        today={today}
      />,
    );

  it("shows one amount, with the rest in the details", () => {
    show({ cash: 80, caps: [caps[0]] });
    expect(screen.getByText("LEFT TODAY")).toBeVisible();
    expect(screen.getByText(/^Budget /)).toBeVisible();
    expect(screen.getByText("− Spent today")).not.toBeVisible();
    expect(screen.getByText("Up to ₱900")).not.toBeVisible();
    expect(screen.getByText(/₱5,481.71/)).not.toBeVisible();
    expect(screen.queryByText(/^Over by/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No BNPL room/)).not.toBeInTheDocument();
  });

  it("warns without a tap when you're over, or a line's cap is used up", () => {
    const over = day.week.morningPace + 60;
    show({ cash: over, caps });
    expect(screen.getByText("Over by ₱60")).toBeVisible();
    expect(screen.getByText("No BNPL room left on SPayLater for this bill.")).toBeVisible();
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

describe("when bills ahead need more than you have", () => {
  const bill = (dueOn: string): ForecastItem => ({
    key: "bill|m",
    kind: "bill",
    flow: "out",
    id: "m",
    name: "Meralco",
    amount: 3000,
    dueOn,
    accountId: null,
    category: "bills",
    estimate: false,
    transactionId: null,
  });
  const say = (dueOn: string) => {
    const money = { items: [bill(dueOn)], today, rules: WORKER_RULES };
    const short = planToday({ inWallets: 3000, cash: 0, ...money });
    const shortfall = findShortfall({ start: 3000, ...money });
    return {
      short,
      pong: pongSays(short, { hasWallets: true, hasPayday: true, shortfall, today }),
    };
  };

  it("says how much and by when, with Fix it", () => {
    const { short, pong } = say("2026-12-08");
    render(<SafeToSpendCard day={short} pong={pong} limitLeft={0} setAside={0} today={today} />);
    expect(screen.getByText("₱1,000 short by Dec 8")).toBeVisible();
    expect(screen.getByText(/Let's fix it before Meralco is due/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Fix it" })).toHaveAttribute("href", "/shortfall");
  });

  it("says when the bill is late or due today", () => {
    expect(say("2026-12-01").pong).toMatchObject({
      title: "₱1,000 short today",
      message: "Meralco is late. Let's fix it.",
    });
    expect(say(today).pong.message).toBe("Meralco is due today. Let's fix it.");
  });
});
