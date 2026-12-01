import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { sendPush, vapidKeys } from "@/lib/web-push";

// The daily send (vercel.json: every day at 00:00 UTC, 8:00 AM in Manila).
// Vercel Cron calls it with `Authorization: Bearer <CRON_SECRET>`. It runs
// signed out, with the publishable key only: push_claim_due checks the same
// secret in the database and hands back today's reminders and phones.

function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

type Due = {
  endpoint: string;
  p256dh: string;
  auth: string;
  title: string;
  body: string;
  url: string;
};

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!secret || !given || !sameSecret(given, secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const keys = vapidKeys();
  if (!keys) return Response.json({ error: "VAPID keys are not set" }, { status: 500 });

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await supabase.rpc("push_claim_due", { cron_secret: secret });
  if (error) return Response.json({ error: "claim failed" }, { status: 500 });

  const due = (data ?? []) as Due[];
  let sent = 0;
  let dropped = 0;
  let failed = 0;
  // A few at a time, so one slow push service doesn't hold up the rest.
  for (let i = 0; i < due.length; i += 10) {
    const results = await Promise.all(
      due.slice(i, i + 10).map(async (d) => {
        const result = await sendPush(d, { title: d.title, body: d.body, url: d.url }, keys);
        if (result === "gone") {
          await supabase.rpc("push_drop_subscription", {
            cron_secret: secret,
            gone_endpoint: d.endpoint,
          });
        }
        return result;
      }),
    );
    sent += results.filter((r) => r === "sent").length;
    dropped += results.filter((r) => r === "gone").length;
    failed += results.filter((r) => r === "failed").length;
  }
  return Response.json({ sent, dropped, failed });
}
