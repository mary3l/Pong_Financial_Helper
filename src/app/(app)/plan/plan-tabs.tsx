import Link from "next/link";

// Plan = Forecast + Bills + Budgets, as tabs at the top (design canvas 3.1,
// 3.3). Each answers one question: will my money last, what do I pay and
// when, and how much for each thing. Bills and Budgets have their own views
// under the tabs. The addresses are the old five tabs', so saved links and
// phone reminders still open the right one.
export function PlanTabs({ current }: { current: "forecast" | "bills" | "budgets" }) {
  const tabs = [
    { key: "forecast", href: "/plan", label: "Forecast" },
    { key: "bills", href: "/plan/payments", label: "Bills" },
    { key: "budgets", href: "/plan/budgets", label: "Budgets" },
  ] as const;
  return (
    // The line under it is an inset shadow, so the current tab's underline sits on it.
    <nav aria-label="Plan" className="flex gap-6 shadow-[inset_0_-2px_0_var(--color-line)]">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={`border-b-[3px] py-2.5 whitespace-nowrap ${
            current === t.key
              ? "border-sea-mark font-extrabold"
              : "border-transparent font-bold text-muted hover:text-ink"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Under Bills: what's due as a list or a calendar, or everything you've set up, to add and change. */
export function BillsViews({ current }: { current: "list" | "calendar" | "manage" }) {
  return (
    <SegmentLinks
      label="Bills view"
      options={[
        { href: "/plan/payments", label: "List", current: current === "list" },
        {
          href: "/plan/payments?view=calendar",
          label: "Calendar",
          current: current === "calendar",
        },
        { href: "/plan/scheduled", label: "Manage", current: current === "manage" },
      ]}
    />
  );
}

/** Under Budgets: your limits, or what you'd like to buy. */
export function BudgetsViews({ current }: { current: "budgets" | "wishlist" }) {
  return (
    <SegmentLinks
      label="Budgets view"
      options={[
        { href: "/plan/budgets", label: "Budgets", current: current === "budgets" },
        { href: "/plan/wishlist", label: "Wishlist", current: current === "wishlist" },
      ]}
    />
  );
}

/** A row of links that works like a segmented control, e.g. 30 · 60 · 90 days. */
export function SegmentLinks({
  label,
  options,
}: {
  label: string;
  options: { href: string; label: string; current: boolean }[];
}) {
  return (
    <nav
      aria-label={label}
      className="grid gap-1 rounded-xl bg-card p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => (
        <Link
          key={o.href}
          href={o.href}
          replace
          scroll={false}
          aria-current={o.current ? "page" : undefined}
          className={`flex h-11 items-center justify-center rounded-lg text-sm ${
            o.current ? "bg-sea font-extrabold text-white" : "font-bold text-muted hover:text-ink"
          }`}
        >
          {o.label}
        </Link>
      ))}
    </nav>
  );
}
