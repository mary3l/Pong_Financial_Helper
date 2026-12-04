import "server-only";
import type { ForecastItem } from "@/lib/forecast";
import { pushReminders } from "@/lib/push-reminders";
import { createClient } from "@/lib/supabase/server";

/**
 * Rewrites your unsent reminders from the forecast Home, Plan or Payments
 * just worked out, so paying or removing something takes its reminder away.
 * Does nothing until a phone has turned notifications on, and never breaks
 * the page: before step 33 is run the tables are missing, and any error is
 * ignored.
 */
export async function savePushReminders(
  items: ForecastItem[],
  today: string,
  /** Student mode: the next allowance (getPlanInputs). */
  allowanceOn: string | null = null,
): Promise<void> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const userId = data?.claims.sub;
    if (!userId) return;
    const phones = await supabase.from("push_subscriptions").select("id").limit(1);
    if (phones.error || !phones.data?.length) return;

    const cleared = await supabase
      .from("push_reminders")
      .delete()
      .is("sent_at", null)
      .gte("send_on", today);
    if (cleared.error) return;
    const rows = pushReminders(items, today, allowanceOn).map((r) => ({ ...r, user_id: userId }));
    // Ones already sent keep their row, so they're skipped rather than sent twice.
    await supabase
      .from("push_reminders")
      .upsert(rows, { onConflict: "user_id,source", ignoreDuplicates: true });
  } catch {
    // The reminders stay as they were.
  }
}
