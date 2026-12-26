import { beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNED_OUT_ERROR } from "@/lib/auth";
import { getPlanInputs } from "@/lib/data";
import { savePushReminders } from "@/lib/push-snapshot";
import { createClient } from "@/lib/supabase/server";
import { sendPush } from "@/lib/web-push";
import { fail, fakeSupabase, type FakeSupabase } from "@/test/fake-supabase";
import {
  removePushEndpoint,
  removePushSubscription,
  saveNotifyPrefs,
  savePushSubscription,
  sendTestPush,
} from "./notify-actions";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/data", () => ({
  getPlanInputs: vi.fn(async () => ({ items: [], accounts: [], allowanceReminder: "2026-12-10" })),
}));
vi.mock("@/lib/push-snapshot", () => ({ savePushReminders: vi.fn(async () => {}) }));
vi.mock("@/lib/web-push", async (real) => ({
  ...(await real<typeof import("@/lib/web-push")>()),
  sendPush: vi.fn(async () => "sent"),
  vapidKeys: vi.fn(() => ({
    publicKey: "pub",
    privateKey: "priv",
    subject: "https://pong.example",
  })),
}));

const PHONE = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  p256dh: "B".repeat(87),
  auth: "a".repeat(22),
  label: "Android",
};

let db: FakeSupabase;
function useDb(
  seed?: Parameters<typeof fakeSupabase>[0],
  opts?: Parameters<typeof fakeSupabase>[1],
) {
  db = fakeSupabase(seed, opts);
  vi.mocked(createClient).mockResolvedValue(db.client);
}

beforeEach(() => {
  vi.clearAllMocks();
  useDb();
});

describe("savePushSubscription", () => {
  it("needs a session", async () => {
    useDb({}, { user: null });
    expect(await savePushSubscription(PHONE)).toEqual({ error: SIGNED_OUT_ERROR });
  });

  it("saves this phone for the signed-in user, turns every kind on and writes reminders", async () => {
    expect(await savePushSubscription(PHONE)).toEqual({});
    const upsert = db.queries.find((q) => q.table === "push_subscriptions" && q.op === "upsert")!;
    expect(upsert.payload).toEqual({ user_id: "user-1", ...PHONE });
    expect(upsert.options).toEqual({ onConflict: "user_id,endpoint" });
    const prefs = db.queries.find((q) => q.table === "notify_settings")!;
    expect(prefs.payload).toEqual({ user_id: "user-1" });
    expect(prefs.options).toEqual({ onConflict: "user_id", ignoreDuplicates: true });
    expect(getPlanInputs).toHaveBeenCalled();
    // Student mode's next allowance gets its reminder too.
    expect(savePushReminders).toHaveBeenCalledWith([], expect.any(String), "2026-12-10");
  });

  it("refuses a push address outside the push services", async () => {
    const result = await savePushSubscription({ ...PHONE, endpoint: "https://evil.example/x" });
    expect(result.error).toBeTruthy();
    expect(db.writeLog()).toEqual([]);
  });

  it("refuses keys that aren't keys", async () => {
    expect((await savePushSubscription({ ...PHONE, auth: "<script>" })).error).toBeTruthy();
    expect((await savePushSubscription({ ...PHONE, p256dh: "short" })).error).toBeTruthy();
    expect(db.writeLog()).toEqual([]);
  });

  it("points to step 33 when the tables are missing", async () => {
    db.respond(() => fail("PGRST205", "no table"));
    expect((await savePushSubscription(PHONE)).error).toMatch(/step 33/);
  });
});

describe("removing a phone", () => {
  it("by id", async () => {
    expect(await removePushSubscription("p1")).toEqual({});
    const del = db.queries.find((q) => q.op === "delete")!;
    expect(del.table).toBe("push_subscriptions");
    expect(del.filters).toEqual([{ method: "eq", args: ["id", "p1"] }]);
  });

  it("by its push address (Turn off on this phone)", async () => {
    expect(await removePushEndpoint(PHONE.endpoint)).toEqual({});
    const del = db.queries.find((q) => q.op === "delete")!;
    expect(del.filters).toEqual([{ method: "eq", args: ["endpoint", PHONE.endpoint] }]);
  });
});

describe("saveNotifyPrefs", () => {
  it("saves exactly the three toggles", async () => {
    const prefs = { bills: true, payday: false, people: true, extra: "x" } as never;
    expect(await saveNotifyPrefs(prefs)).toEqual({});
    const [row] = db.writes("notify_settings", "upsert") as Record<string, unknown>[];
    expect(row).toEqual({
      user_id: "user-1",
      bills: true,
      payday: false,
      people: true,
      updated_at: expect.any(String),
    });
  });
});

describe("sendTestPush", () => {
  const phone = { id: "p1", user_id: "user-1", ...PHONE };

  it("asks to turn on first when there's no phone", async () => {
    expect((await sendTestPush()).error).toMatch(/turn on/i);
  });

  it("sends to each phone", async () => {
    useDb({ push_subscriptions: [phone, { ...phone, id: "p2" }] });
    expect(await sendTestPush()).toEqual({ sent: 2 });
    expect(sendPush).toHaveBeenCalledTimes(2);
  });

  it("removes a phone that's gone", async () => {
    useDb({ push_subscriptions: [phone] });
    vi.mocked(sendPush).mockResolvedValueOnce("gone");
    expect((await sendTestPush()).error).toBeTruthy();
    const del = db.queries.find((q) => q.op === "delete")!;
    expect(del.filters).toEqual([{ method: "in", args: ["id", ["p1"]] }]);
  });
});
