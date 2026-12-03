import { addDays, isValidDate } from "@/lib/dates";
import { WORKER_RULES, type PlanRules } from "@/lib/payment-plan";

// Student mode: an allowance instead of a payslip. It's two values on the
// signed-in user (Supabase user_metadata, next to setup_done): whether it's
// on, and the day you expect your next allowance. Payroll stays saved, just
// hidden. Pure, so the browser can use it too.

/** What a student always keeps in their wallets (workers keep PLAN_FLOOR). */
export const STUDENT_FLOOR = 500;
/** The next allowance can be set up to this many days ahead. */
export const ALLOWANCE_MAX_DAYS = 366;

export type StudentMode = {
  student: boolean;
  /** The day you expect your next allowance. Null when not set. */
  nextAllowanceOn: string | null;
};

export const WORKER_MODE: StudentMode = { student: false, nextAllowanceOn: null };

/** Reads the mode from a user's metadata; anything unexpected is a worker. */
export function studentModeOf(meta: Record<string, unknown> | null | undefined): StudentMode {
  if (meta?.student !== true) return WORKER_MODE;
  const next = meta.next_allowance_on;
  return { student: true, nextAllowanceOn: isValidDate(next) ? next : null };
}

/** The next allowance while it's still ahead; null once the day comes (log it, then set the next). */
export function upcomingAllowance(mode: StudentMode, today: string): string | null {
  return mode.student && mode.nextAllowanceOn && mode.nextAllowanceOn > today
    ? mode.nextAllowanceOn
    : null;
}

/**
 * How the payment plan works for you. A student keeps STUDENT_FLOOR, and the
 * daily amount lasts until the next allowance; with none set (or it's past),
 * the whole plan, like a worker's.
 */
export function planRulesFor(mode: StudentMode, today: string): PlanRules {
  if (!mode.student) return WORKER_RULES;
  return { floor: STUDENT_FLOOR, endsOn: upcomingAllowance(mode, today) };
}

/** What's wrong with a next-allowance date, or null. It has to be after today. */
export function allowanceDateProblem(value: unknown, today: string): string | null {
  if (!isValidDate(value)) return "Pick a date.";
  if (value <= today) return "Pick a day after today.";
  if (value > addDays(today, ALLOWANCE_MAX_DAYS)) return "Pick a day within a year.";
  return null;
}
