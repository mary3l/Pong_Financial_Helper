import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { fakeSupabase } from "@/test/fake-supabase";
import { getTransactions } from "./data";

vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const row = (i: number) => ({
  id: `t${String(i).padStart(5, "0")}`,
  type: "expense",
  amount: 10,
  account_id: "w1",
  to_account_id: null,
  to_amount: null,
  category: "food",
  subcategory: null,
  note: "",
  occurred_on: "2026-11-20",
  created_at: null,
  occurred_time: null,
  split_id: null,
});

describe("getTransactions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads past Supabase's 1,000-row cap, page by page, with no row twice", async () => {
    const db = fakeSupabase({ transactions: Array.from({ length: 2300 }, (_, i) => row(i)) });
    vi.mocked(createClient).mockResolvedValue(db.client);
    const txns = await getTransactions({ from: "2026-11-01", to: "2026-11-30" });
    expect(txns).toHaveLength(2300);
    expect(new Set(txns.map((t) => t.id)).size).toBe(2300);
    expect(db.queries.filter((q) => q.table === "transactions")).toHaveLength(3);
  });

  it("asks once when there's a limit", async () => {
    const db = fakeSupabase({ transactions: Array.from({ length: 1500 }, (_, i) => row(i)) });
    vi.mocked(createClient).mockResolvedValue(db.client);
    expect(await getTransactions({ limit: 30 })).toHaveLength(30);
    expect(db.queries.filter((q) => q.table === "transactions")).toHaveLength(1);
  });
});
