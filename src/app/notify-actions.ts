"use server";

import { refresh } from "next/cache";
import { SIGNED_OUT_ERROR, signedInClient } from "@/lib/auth";
import { getPlanInputs } from "@/lib/data";
import { today as getToday } from "@/lib/dates";
import { asLineBills } from "@/lib/line-bills";
import { PUSH_DAYS } from "@/lib/push-reminders";
import { savePushReminders } from "@/lib/push-snapshot";
import { isPushEndpoint, sendPush, vapidKeys } from "@/lib/web-push";

export type NotifyResult = { error?: string; sent?: number };

const MISSING_TABLES = "Run step 33 in supabase/SQL_GUIDE.md first.";
const TRY_AGAIN = "Couldn't save. Please try again.";

function failed(error: { code?: string } | null): NotifyResult | null {
  if (!error) return null;
  return { error: error.code === "PGRST205" ? MISSING_TABLES : TRY_AGAIN };
}

const isKey = (v: unknown, min: number, max: number): v is string =>
  typeof v === "string" && /^[A-Za-z0-9_-]+$/.test(v) && v.length >= min && v.length <= max;

export type PhoneInput = { endpoint: string; p256dh: string; auth: string; label: string };

/** Settings › Notifications › Turn on: saves this phone's push address. */
export async function savePushSubscription(input: PhoneInput): Promise<NotifyResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims.sub;
  if (!userId) return { error: SIGNED_OUT_ERROR };
  if (
    !isPushEndpoint(input?.endpoint) ||
    !isKey(input.p256dh, 80, 100) ||
    !isKey(input.auth, 16, 32)
  ) {
    return { error: "This browser can't get notifications." };
  }
  const label = typeof input.label === "string" ? input.label.trim().slice(0, 40) || null : null;

  const saved = await supabase
    .from("push_subscriptions")
    .upsert(
      { user_id: userId, endpoint: input.endpoint, p256dh: input.p256dh, auth: input.auth, label },
      { onConflict: "user_id,endpoint" },
    );
  const error = failed(saved.error);
  if (error) return error;
  // Everything on to start with; the toggles change it.
  await supabase
    .from("notify_settings")
    .upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });

  // Write the reminders now rather than waiting for Home to open.
  try {
    const today = getToday();
    const { items, accounts, allowanceReminder } = await getPlanInputs(today, PUSH_DAYS);
    await savePushReminders(asLineBills(items, accounts), today, allowanceReminder);
  } catch {
    // Home writes them next time it opens.
  }
  refresh();
  return {};
}

/** Remove (a phone in the list), by its row id. */
export async function removePushSubscription(id: string): Promise<NotifyResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { error } = await supabase.from("push_subscriptions").delete().eq("id", id);
  if (error) return failed(error)!;
  refresh();
  return {};
}

/** Turn off on this phone, by its push address. */
export async function removePushEndpoint(endpoint: string): Promise<NotifyResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  if (typeof endpoint !== "string") return {};
  const { error } = await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
  if (error) return failed(error)!;
  refresh();
  return {};
}

export type NotifyPrefs = { bills: boolean; payday: boolean; people: boolean };

/** The toggles: which kinds of reminder to send. */
export async function saveNotifyPrefs(prefs: NotifyPrefs): Promise<NotifyResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims.sub;
  if (!userId) return { error: SIGNED_OUT_ERROR };
  const row = {
    user_id: userId,
    bills: prefs?.bills === true,
    payday: prefs?.payday === true,
    people: prefs?.people === true,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from("notify_settings").upsert(row, { onConflict: "user_id" });
  if (error) return failed(error)!;
  refresh();
  return {};
}

/** Send a test: one notification to each of your phones, right away. */
export async function sendTestPush(): Promise<NotifyResult> {
  const supabase = await signedInClient();
  if (!supabase) return { error: SIGNED_OUT_ERROR };
  const keys = vapidKeys();
  if (!keys) return { error: "Notifications aren't set up on the server yet." };

  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth");
  if (error) return failed(error)!;
  const phones = (data ?? []) as { id: string; endpoint: string; p256dh: string; auth: string }[];
  if (!phones.length) return { error: "Turn on notifications on this phone first." };

  let sent = 0;
  const gone: string[] = [];
  for (const phone of phones) {
    const result = await sendPush(
      phone,
      { title: "Pong", body: "Notifications are on", url: "/settings" },
      keys,
    );
    if (result === "sent") sent++;
    if (result === "gone") gone.push(phone.id);
  }
  if (gone.length) {
    await supabase.from("push_subscriptions").delete().in("id", gone);
    refresh();
  }
  return sent ? { sent } : { error: "Couldn't reach your phone. Turn notifications on again." };
}
