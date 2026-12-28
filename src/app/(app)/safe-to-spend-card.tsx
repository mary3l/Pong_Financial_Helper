import Link from "next/link";
import { Pong, type PongMood } from "@/components/pong";
import { addDays, formatShortDay } from "@/lib/dates";
import { formatPeso, roundCents } from "@/lib/money";
import { PLAN_DAYS, type PlanToday } from "@/lib/payment-plan";
import { shortfallTitle, type Shortfall } from "@/lib/shortfall";

// Home's Safe to spend card (design canvas 2.1), with Pong in the corner
// saying how it's going. The amount is what's left of today's share of this
// week's pool from the payment plan (weekPlan). Cash only; BNPL has its own
// cap on each bill. One amount to read at a glance: how it's worked out, the
// caps and the BNPL limit are in the details, so none of them looks like
// money you have.

export type PongLine = {
  mood: PongMood;
  message: string;
  link?: { href: string; label: string };
  /** The news itself, over the message, with a button to act on it: you're short. */
  title?: string;
  button?: { href: string; label: string };
};

export function SafeToSpendCard({
  day,
  pong,
  limitLeft,
  setAside,
  today,
  student = false,
  nextAllowance = null,
}: {
  day: PlanToday;
  /** What Pong says about it, with his face to match. */
  pong: PongLine;
  /** What's left of every BNPL limit together. */
  limitLeft: number;
  setAside: number;
  today: string;
  /** Student mode: the money lasts until the next allowance. */
  student?: boolean;
  nextAllowance?: string | null;
}) {
  const { week } = day;
  const { left: weekLeft, spent: weekSpent } = week;
  // Today's share of the week: this morning's pace, less what you spent today
  // (the same amount the widget shows).
  const allowance = week.morningPace;
  const spent = day.cash;
  const left = roundCents(allowance - spent);
  // Each line's cap on the bill today's buys land on.
  const current = day.caps.filter((c) => c.from <= today && today < c.until);
  // The caps are in the details; one with nothing left says so without a tap.
  const full = current.filter((c) => c.left <= 0);
  const amount = formatPeso(left);
  // Pong sits beside the amount, so longer amounts get a smaller size instead of running under him.
  const amountSize =
    amount.length <= 5
      ? "text-5xl sm:text-5xl"
      : amount.length <= 8
        ? "text-4xl sm:text-5xl"
        : "text-3xl sm:text-4xl";
  // What this week has to spend: the pool, less anything bills ahead need back.
  const budget = week.pool - week.heldForBills;
  return (
    <section className="relative flex flex-col gap-1.5 overflow-hidden rounded-3xl bg-sea p-6 text-white lg:p-7">
      <div
        aria-hidden="true"
        className="absolute -top-12 -right-10 h-40 w-40 rounded-full bg-sea-light"
      />
      <div className="relative flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 className="text-sm font-bold text-sea-text">LEFT TODAY</h2>
          <p
            className={`font-display leading-none font-semibold whitespace-nowrap ${amountSize} ${left < 0 ? "text-sun" : ""}`}
          >
            {amount}
          </p>
          {left < 0 && (
            <p className="w-fit rounded-full bg-sun px-2 py-0.5 text-xs font-extrabold text-ink">
              Over by {formatPeso(-left)}
            </p>
          )}
          <p className="text-sm leading-snug text-sea-text">
            Budget {formatPeso(budget)} this week
          </p>
          {student && nextAllowance && (
            <Link
              href="/settings/allowance"
              className="w-fit text-sm leading-snug font-bold text-white underline underline-offset-4"
            >
              Next allowance · {formatShortDay(nextAllowance, today)}
            </Link>
          )}
        </div>
        <Pong
          mood={pong.mood}
          size={84}
          className="pong-peek -mt-1 -mr-2 shrink-0 drop-shadow-[0_3px_0_rgba(0,0,0,0.18)]"
        />
      </div>
      {pong.message && (
        <div className="relative mt-1 flex flex-col gap-2.5 rounded-[18px_6px_18px_18px] bg-sea-deep/60 px-3.5 py-2.5 text-sm leading-snug text-sea-text">
          <p>
            {pong.title && (
              <strong className="block text-lg leading-snug text-white">{pong.title}</strong>
            )}
            {pong.message}
            {pong.link && (
              <>
                {" "}
                <Link
                  href={pong.link.href}
                  className="font-extrabold text-white underline underline-offset-4"
                >
                  {pong.link.label}
                </Link>
              </>
            )}
          </p>
          {pong.button && (
            <Link
              href={pong.button.href}
              className="mb-1 flex min-h-11 items-center justify-center rounded-xl bg-sun px-4 text-base font-extrabold text-ink"
            >
              {pong.button.label}
            </Link>
          )}
        </div>
      )}
      {full.length > 0 && (
        <p className="relative mt-1 rounded-2xl bg-sea-deep/60 px-3.5 py-2.5 text-sm leading-snug text-sea-text">
          No BNPL room left on {new Intl.ListFormat("en").format(full.map((c) => c.name))} for this
          bill.
        </p>
      )}
      <details className="group relative">
        <summary className="flex h-11 w-fit cursor-pointer list-none items-center text-sm font-extrabold text-white underline underline-offset-4 [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">See the details</span>
          <span className="hidden group-open:inline">Hide the details</span>
        </summary>
        <dl className="flex flex-col gap-1.5 rounded-2xl bg-sea-deep px-4 py-3.5 text-sm">
          <BreakdownLine
            label={`This week · ${formatShortDay(week.from, today)}–${formatShortDay(addDays(week.until, -1), today)}`}
            value={formatPeso(week.pool)}
          />
          {week.heldForBills > 0 && (
            <BreakdownLine label="− Held for bills" value={formatPeso(week.heldForBills)} />
          )}
          <BreakdownLine
            label="− Spent before today"
            value={formatPeso(roundCents(weekSpent - spent))}
          />
          <BreakdownLine
            label={`÷ ${week.daysLeft} ${week.daysLeft === 1 ? "day" : "days"} left`}
            value={`${formatPeso(allowance)} today`}
            divider
          />
          <BreakdownLine label="− Spent today" value={formatPeso(spent)} />
          <BreakdownLine label="= Left today" value={formatPeso(left)} strong divider />
          <BreakdownLine label="Left this week" value={formatPeso(weekLeft)} divider />
          <BreakdownLine label="Always keep" value={formatPeso(day.plan.floor)} />
        </dl>
        {current.length > 0 && (
          <div className="flex flex-col gap-2 pt-3">
            <h3 className="text-footnote font-bold text-sea-text">BNPL CAP · THIS BILL</h3>
            <ul className="grid grid-cols-2 gap-1.5">
              {current.map((c) => (
                <li key={c.lineId} className="flex flex-col rounded-xl bg-sea-deep px-3 py-2">
                  <span className="text-xs font-extrabold text-sea-text">{c.name}</span>
                  <span className="font-display text-lg font-semibold">
                    {c.left > 0 ? `Up to ${formatPeso(c.left)}` : "None"}
                  </span>
                  <span className="text-2xs text-sea-text">
                    {formatPeso(c.used)} of {formatPeso(c.cap)} · bill{" "}
                    {formatShortDay(c.due, today)}
                  </span>
                </li>
              ))}
            </ul>
            {limitLeft > 0 && (
              <p className="text-xs text-sea-text">
                BNPL limit you haven&apos;t used: {formatPeso(limitLeft)}
              </p>
            )}
          </div>
        )}
        <p className="pt-2 text-footnote leading-snug text-sea-text">
          {student && nextAllowance
            ? `Every bill, loan and BNPL bill until your allowance on ${formatShortDay(nextAllowance, today)} counts`
            : `Every bill, loan, BNPL bill and payday in the next ${PLAN_DAYS} days counts`}
          , and what you usually put on BNPL is held on its bill day.
          {setAside > 0 && <> Your {formatPeso(setAside)} in savings doesn&apos;t.</>}{" "}
          <Link
            href="/plan/payments"
            className="font-extrabold text-white underline underline-offset-4"
          >
            See your bills
          </Link>
        </p>
      </details>
    </section>
  );
}

function BreakdownLine({
  label,
  value,
  strong = false,
  divider = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
  divider?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-3 ${strong ? "font-extrabold" : ""} ${divider ? "border-t border-sea-light pt-1.5" : ""}`}
    >
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function pongSays(
  day: PlanToday,
  {
    hasWallets,
    hasPayday,
    student = false,
    nextAllowance = null,
    shortfall = null,
    today = "",
  }: {
    hasWallets: boolean;
    hasPayday: boolean;
    student?: boolean;
    nextAllowance?: string | null;
    /** Bills ahead need more than you have now, and today's date to say when. */
    shortfall?: Shortfall | null;
    today?: string;
  },
): PongLine {
  if (!hasWallets) {
    return {
      mood: "ask",
      message:
        "Add your wallets and payday, and I'll work out how much you can safely spend each day.",
      link: { href: "/setup", label: "Set up wallets" },
    };
  }
  const { plan, week } = day;
  if (student && !nextAllowance) {
    return {
      mood: "listen",
      message: "When's your next allowance?",
      link: { href: "/settings/allowance", label: "Set next allowance" },
    };
  }
  if (!student && !hasPayday && week.spent === 0) {
    return {
      mood: "listen",
      message: "When's payday? Tell me and I'll plan around it.",
      link: { href: "/settings/payday", label: "Set payday" },
    };
  }
  if (shortfall) {
    const { cause } = shortfall;
    return {
      mood: "worried",
      title: shortfallTitle(shortfall, today),
      message:
        cause.dueOn < today
          ? `${cause.name} is late. Let's fix it.`
          : cause.dueOn === today
            ? `${cause.name} is due today. Let's fix it.`
            : `Let's fix it before ${cause.name} is due.`,
      button: { href: "/shortfall", label: "Fix it" },
    };
  }
  if (plan.short) {
    return {
      mood: "worried",
      message: "Bills ahead need more than you have. Let's go easy.",
      link: { href: "/plan/payments", label: "See bills" },
    };
  }
  // Nothing spent this week yet: the amount says it all, so no bubble.
  if (week.spent === 0) return { mood: "peek", message: "" };
  // Over: the card's Over by tag already says it, so Pong just looks worried.
  if (week.left < 0) return { mood: "worried", message: "" };
  if (week.left === 0) return { mood: "listen", message: "This week's used up · new week Monday" };
  if (week.pace < plan.perDay / 2)
    return { mood: "listen", message: `Go easy · ${formatPeso(week.pace)} a day till Sunday` };
  return { mood: "happy", message: "On track this week" };
}
