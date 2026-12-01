import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendPush } from "@/lib/web-push";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn(() => ({ rpc })) }));
vi.mock("@/lib/web-push", () => ({
  sendPush: vi.fn(async () => "sent"),
  vapidKeys: vi.fn(() => ({
    publicKey: "pub",
    privateKey: "priv",
    subject: "https://pong.example",
  })),
}));

const { GET } = await import("./route");

const due = (endpoint: string) => ({
  endpoint,
  p256dh: "k",
  auth: "a",
  title: "Meralco due today",
  body: "₱2,450",
  url: "/plan/payments",
});

function call(authorization?: string) {
  const headers = new Headers(authorization ? { authorization } : {});
  return GET(new NextRequest("https://pong.example/api/push/send", { headers }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "s3cret");
  rpc.mockImplementation(async (fn: string) =>
    fn === "push_claim_due"
      ? {
          data: [due("https://fcm.googleapis.com/a"), due("https://fcm.googleapis.com/b")],
          error: null,
        }
      : { data: null, error: null },
  );
});

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/push/send", () => {
  it("refuses a missing or wrong secret, and never touches the database", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses everything when no secret is set up", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
  });

  it("claims today's reminders with the secret and sends each one", async () => {
    const res = await call("Bearer s3cret");
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("push_claim_due", { cron_secret: "s3cret" });
    expect(sendPush).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sendPush).mock.calls[0][1]).toEqual({
      title: "Meralco due today",
      body: "₱2,450",
      url: "/plan/payments",
    });
    expect(await res.json()).toEqual({ sent: 2, dropped: 0, failed: 0 });
  });

  it("drops a phone that's gone", async () => {
    vi.mocked(sendPush).mockResolvedValueOnce("gone");
    const res = await call("Bearer s3cret");
    expect(rpc).toHaveBeenCalledWith("push_drop_subscription", {
      cron_secret: "s3cret",
      gone_endpoint: "https://fcm.googleapis.com/a",
    });
    expect(await res.json()).toEqual({ sent: 1, dropped: 1, failed: 0 });
  });
});
