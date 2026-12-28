import { beforeEach, describe, expect, it, vi } from "vitest";
import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { SIGNED_OUT_ERROR } from "@/lib/auth";
import { fail, fakeSupabase, type FakeSupabase } from "@/test/fake-supabase";
import { removePaydaySaving, savePaydaySaving, skipSaving, undoSkip } from "./saving-actions";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const GCASH = "11111111-1111-1111-1111-111111111111";
const GOTYME = "22222222-2222-2222-2222-222222222222";
const EMERGENCY = "33333333-3333-3333-3333-333333333333";
const USD = "44444444-4444-4444-4444-444444444444";
const SAVING = "55555555-5555-5555-5555-555555555555";

const wallet = (id: string, name: string, patch = {}) => ({
  id,
  name,
  type: "ewallet",
  purpose: "spending",
  currency: "PHP",
  archived: false,
  ...patch,
});
const accounts = [
  wallet(GCASH, "GCash"),
  wallet(GOTYME, "GoTyme", { purpose: "savings" }),
  wallet(EMERGENCY, "Emergency fund", { type: "cash", purpose: "emergency" }),
  wallet(USD, "Dollars", { type: "bank", currency: "USD" }),
];
const payday = { id: "pay", kind: "payday" };

let db: FakeSupabase;
function useDb(
  seed?: Parameters<typeof fakeSupabase>[0],
  opts?: Parameters<typeof fakeSupabase>[1],
) {
  db = fakeSupabase(seed, opts);
  vi.mocked(createClient).mockResolvedValue(db.client);
  return db;
}

const input = { toAccountId: GOTYME, amount: 2000.004, accountId: GCASH };

beforeEach(() => {
  vi.clearAllMocks();
  useDb({ accounts, recurring_items: [payday] });
});

describe("savePaydaySaving", () => {
  it.each<[string, Partial<typeof input>, string]>([
    ["no amount", { amount: 0 }, "Enter an amount above ₱0."],
    ["no wallet to save into", { toAccountId: "" }, "Pick where it goes."],
    ["from the same wallet", { accountId: GOTYME }, "Pick a spending wallet to move it from."],
  ])("rejects %s without touching the database", async (_, patch, error) => {
    expect(await savePaydaySaving({ ...input, ...patch })).toEqual({ error });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("saves it on every payday, named for its wallet", async () => {
    expect(await savePaydaySaving(input)).toEqual({});
    expect(db.writes("recurring_items", "insert")).toEqual([
      expect.objectContaining({
        kind: "saving",
        name: "Save → GoTyme",
        amount: 2000,
        account_id: GCASH,
        to_account_id: GOTYME,
        category: null,
      }),
    ]);
    expect(refresh).toHaveBeenCalledOnce();
    // From any wallet, into the emergency fund.
    expect(
      await savePaydaySaving({ toAccountId: EMERGENCY, amount: 500, accountId: null }),
    ).toEqual({});
  });

  it("only into one of your peso savings wallets, from a spending one", async () => {
    const SAVINGS_ONLY = { error: "Pick one of your savings wallets." };
    expect(await savePaydaySaving({ ...input, toAccountId: GCASH, accountId: null })).toEqual(
      SAVINGS_ONLY,
    );
    expect(await savePaydaySaving({ ...input, toAccountId: USD })).toEqual(SAVINGS_ONLY);
    expect(await savePaydaySaving({ ...input, accountId: EMERGENCY })).toEqual({
      error: "Pick a spending wallet to move it from.",
    });
    expect(db.writes("recurring_items")).toEqual([]);
  });

  it("needs a payday, and says when the wallet saves already", async () => {
    useDb({ accounts });
    expect(await savePaydaySaving(input)).toEqual({
      error: "Set your payday first, so I know when to save.",
    });
    useDb({ accounts, recurring_items: [payday] });
    db.respond((q) =>
      q.table === "recurring_items" && q.op === "insert" ? fail("23505", "duplicate") : undefined,
    );
    expect(await savePaydaySaving(input)).toEqual({
      error: "GoTyme already saves every payday. Edit it.",
    });
  });

  it("changes one, and asks for step 32 before the migration is run", async () => {
    useDb({ accounts, recurring_items: [payday, { id: SAVING, kind: "saving", amount: 1000 }] });
    expect(await savePaydaySaving({ ...input, amount: 1500 }, SAVING)).toEqual({});
    expect(db.table("recurring_items")[1]).toMatchObject({ amount: 1500 });
    useDb({ accounts, recurring_items: [payday] });
    db.respond((q) =>
      q.table === "recurring_items" && q.op === "insert" ? fail("23514", "check") : undefined,
    );
    expect(await savePaydaySaving(input)).toEqual({
      error: "To save every payday, run step 32 in supabase/SQL_GUIDE.md first.",
    });
  });

  it("needs a session", async () => {
    useDb({}, { user: null });
    expect(await savePaydaySaving(input)).toEqual({ error: SIGNED_OUT_ERROR });
  });
});

describe("removePaydaySaving", () => {
  it("removes a saving, never a payday or bill", async () => {
    useDb({
      recurring_items: [
        { id: SAVING, kind: "saving" },
        { id: GCASH, kind: "payday" },
      ],
    });
    expect(await removePaydaySaving(SAVING)).toEqual({});
    expect(await removePaydaySaving(GCASH)).toEqual({
      error: "Couldn't remove that. Please try again.",
    });
    expect(db.table("recurring_items")).toEqual([{ id: GCASH, kind: "payday" }]);
  });
});

describe("skipSaving and undoSkip", () => {
  const recurring_items = [payday, { id: SAVING, kind: "saving" }, { id: GCASH, kind: "bill" }];
  const skips = () => db.table("saving_skips");

  it("skips one payday, and undoes only that one", async () => {
    useDb({ recurring_items });
    expect(await skipSaving(SAVING, "2026-12-30")).toEqual({});
    expect(await skipSaving(SAVING, "2027-01-15")).toEqual({});
    expect(skips()).toEqual([
      expect.objectContaining({ recurring_item_id: SAVING, due_on: "2026-12-30" }),
      expect.objectContaining({ recurring_item_id: SAVING, due_on: "2027-01-15" }),
    ]);
    expect(await undoSkip(SAVING, "2026-12-30")).toEqual({});
    expect(skips().map((s) => s.due_on)).toEqual(["2027-01-15"]);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("only a payday saving, on a real date, signed in", async () => {
    useDb({ recurring_items });
    expect(await skipSaving(GCASH, "2026-12-30")).toEqual({
      error: "That payday saving is gone. Refresh and try again.",
    });
    expect((await skipSaving(SAVING, "payday")).error).toBeTruthy();
    expect((await undoSkip("x", "2026-12-30")).error).toBeTruthy();
    expect(skips()).toEqual([]);
    useDb({ recurring_items }, { user: null });
    expect(await skipSaving(SAVING, "2026-12-30")).toEqual({ error: SIGNED_OUT_ERROR });
    expect(await undoSkip(SAVING, "2026-12-30")).toEqual({ error: SIGNED_OUT_ERROR });
  });

  it("is fine when it's skipped already, and asks for step 36 before the migration", async () => {
    const step = { error: "To skip a payday, run step 36 in supabase/SQL_GUIDE.md first." };
    useDb({ recurring_items });
    db.respond((q) => (q.table === "saving_skips" ? fail("23505", "duplicate") : undefined));
    expect(await skipSaving(SAVING, "2026-12-30")).toEqual({});
    useDb({ recurring_items });
    db.respond((q) => (q.table === "saving_skips" ? fail("PGRST205", "no table") : undefined));
    expect(await skipSaving(SAVING, "2026-12-30")).toEqual(step);
    expect(await undoSkip(SAVING, "2026-12-30")).toEqual(step);
  });
});
