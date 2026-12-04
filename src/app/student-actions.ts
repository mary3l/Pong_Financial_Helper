"use server";

import { refresh } from "next/cache";
import { SIGNED_OUT_ERROR, signedInClient } from "@/lib/auth";
import { CATEGORY_ICONS, categoryKey } from "@/lib/categories";
import { today as getToday } from "@/lib/dates";
import { allowanceDateProblem } from "@/lib/student";

// Student mode (src/lib/student.ts): Setup › Your pay › Student, or
// Settings › Student. Both values live in the user's metadata, so there's no
// table: the session token carries them, and it's refreshed after each save.

export type StudentResult = { error?: string };

type Client = NonNullable<Awaited<ReturnType<typeof signedInClient>>>;

const iconOf = (name: string) =>
  (CATEGORY_ICONS.find((i) => i.name === name) ?? CATEGORY_ICONS[0]).icon;

/** Added when student mode goes on, unless you already have them. */
const STUDENT_CATEGORIES = [
  { type: "income", label: "Allowance", icon: iconOf("Side income"), tint: "bg-sea-tint" },
  { type: "expense", label: "School", icon: iconOf("School"), tint: "bg-sky-tint" },
] as const;

async function saveMeta(supabase: Client, data: Record<string, unknown>): Promise<StudentResult> {
  const { error } = await supabase.auth.updateUser({ data });
  if (error) return { error: "Couldn't save that. Please try again." };
  // The session token carries user metadata: refresh it so every screen sees it now.
  await supabase.auth.refreshSession();
  refresh();
  return {};
}

/** Turns student mode on or off. Nothing is deleted either way. */
export async function setStudentMode(on: boolean): Promise<StudentResult> {
  if (typeof on !== "boolean") return { error: "Pick Working or Student." };
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  if (on) await addStudentCategories(supabase);
  return saveMeta(supabase, { student: on });
}

/** The day you expect your next allowance, or null to clear it. */
export async function setNextAllowance(date: string | null): Promise<StudentResult> {
  if (date !== null) {
    const problem = allowanceDateProblem(date, getToday());
    if (problem) return { error: problem };
  }
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  return saveMeta(supabase, { next_allowance_on: date });
}

/**
 * Setup › Your pay › Student: turns student mode on, with the next allowance
 * if you picked one, in one save.
 */
export async function startAsStudent(date: string | null): Promise<StudentResult> {
  if (date !== null) {
    const problem = allowanceDateProblem(date, getToday());
    if (problem) return { error: problem };
  }
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  await addStudentCategories(supabase);
  return saveMeta(supabase, { student: true, next_allowance_on: date });
}

/**
 * Allowance (income) and School (expense) as your own categories. Best
 * effort: before step 27 there's no table, and a name you already have is
 * kept as it is.
 */
async function addStudentCategories(supabase: Client): Promise<void> {
  const { data, error } = await supabase.from("user_categories").select("key, label, type");
  if (error) return;
  const mine = (data ?? []) as { key: string; label: string; type: string }[];
  const rows = STUDENT_CATEGORIES.filter(
    (c) => !mine.some((m) => m.type === c.type && m.label.toLowerCase() === c.label.toLowerCase()),
  ).map((c) => ({ ...c, key: uniqueKey(categoryKey(c.label), mine) }));
  if (rows.length) await supabase.from("user_categories").insert(rows);
}

function uniqueKey(base: string, mine: { key: string }[]): string {
  const taken = new Set(mine.map((m) => m.key));
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}
