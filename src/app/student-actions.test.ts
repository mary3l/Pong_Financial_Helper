import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { SIGNED_OUT_ERROR } from "@/lib/auth";
import { fail, fakeSupabase, type FakeSupabase } from "@/test/fake-supabase";
import { setNextAllowance, setStudentMode, startAsStudent } from "./student-actions";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

let db: FakeSupabase;
function useDb(
  seed?: Parameters<typeof fakeSupabase>[0],
  opts?: Parameters<typeof fakeSupabase>[1],
) {
  db = fakeSupabase(seed, opts);
  vi.mocked(createClient).mockResolvedValue(db.client);
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
  // Dec 3 2026 in Manila.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-03T02:00:00Z"));
  useDb();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("setStudentMode", () => {
  it("turns it on, adds Allowance and School, and refreshes the session", async () => {
    expect(await setStudentMode(true)).toEqual({});
    expect(db.auth.updateUser).toHaveBeenCalledWith({ data: { student: true } });
    expect(db.auth.refreshSession).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
    expect(db.writes("user_categories", "insert")).toEqual([
      [
        expect.objectContaining({ type: "income", label: "Allowance", key: "u_allowance" }),
        expect.objectContaining({ type: "expense", label: "School", key: "u_school" }),
      ],
    ]);
  });

  it("keeps categories you already have, and finds a free key for the rest", async () => {
    useDb({
      user_categories: [
        { key: "u_allowance", label: "allowance", type: "income" },
        { key: "u_school", label: "School fees", type: "expense" },
      ],
    });
    await setStudentMode(true);
    expect(db.writes("user_categories", "insert")).toEqual([
      [expect.objectContaining({ label: "School", key: "u_school_2" })],
    ]);
  });

  it("still turns on before the categories table exists", async () => {
    db.respond((q) => (q.table === "user_categories" ? fail("PGRST205") : undefined));
    expect(await setStudentMode(true)).toEqual({});
    expect(db.auth.updateUser).toHaveBeenCalledWith({ data: { student: true } });
  });

  it("turns it off without touching categories", async () => {
    expect(await setStudentMode(false)).toEqual({});
    expect(db.auth.updateUser).toHaveBeenCalledWith({ data: { student: false } });
    expect(db.queries.some((q) => q.table === "user_categories")).toBe(false);
  });

  it("reports a failed save", async () => {
    db.auth.updateUser.mockResolvedValueOnce({ data: {}, error: { message: "x" } });
    expect(await setStudentMode(false)).toEqual({ error: "Couldn't save that. Please try again." });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("needs you signed in", async () => {
    useDb({}, { user: null });
    expect(await setStudentMode(true)).toEqual({ error: SIGNED_OUT_ERROR });
  });
});

describe("setNextAllowance", () => {
  it("saves a day after today", async () => {
    expect(await setNextAllowance("2026-12-10")).toEqual({});
    expect(db.auth.updateUser).toHaveBeenCalledWith({
      data: { next_allowance_on: "2026-12-10" },
    });
    expect(db.auth.refreshSession).toHaveBeenCalled();
  });

  it("clears it", async () => {
    expect(await setNextAllowance(null)).toEqual({});
    expect(db.auth.updateUser).toHaveBeenCalledWith({ data: { next_allowance_on: null } });
  });

  it.each([
    ["today", "2026-12-03", "Pick a day after today."],
    ["not a date", "next week", "Pick a date."],
  ])("rejects %s before asking Supabase", async (_, date, error) => {
    expect(await setNextAllowance(date)).toEqual({ error });
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("startAsStudent", () => {
  it("turns on student mode with the next allowance in one save", async () => {
    expect(await startAsStudent("2026-12-10")).toEqual({});
    expect(db.auth.updateUser).toHaveBeenCalledOnce();
    expect(db.auth.updateUser).toHaveBeenCalledWith({
      data: { student: true, next_allowance_on: "2026-12-10" },
    });
    expect(db.writes("user_categories", "insert")).toHaveLength(1);
  });

  it("works without a date", async () => {
    expect(await startAsStudent(null)).toEqual({});
    expect(db.auth.updateUser).toHaveBeenCalledWith({
      data: { student: true, next_allowance_on: null },
    });
  });
});
