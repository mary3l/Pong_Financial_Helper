import { describe, expect, it } from "vitest";
import { scheduledItems, type ForecastItem } from "@/lib/forecast";
import { WORKER_RULES } from "@/lib/payment-plan";
import { findShortfall, pautangToAsk, shortfallFixes, shortfallTitle } from "@/lib/shortfall";

// Monday, Jan 4 2027. ₱6,200 in wallets; ₱14,000 pay on the 15th and 30th.
const today = "2027-01-04";
const item = (name: string, amount: number, dueOn: string, over: Partial<ForecastItem> = {}) =>
  ({
    key: `bill|${name}|${dueOn}`,
    kind: "bill",
    flow: "out",
    id: name,
    name,
    amount,
    dueOn,
    accountId: null,
    category: "bills",
    estimate: false,
    transactionId: null,
    ...over,
  }) as ForecastItem;
const pay = (dueOn: string) => item("Payday", 14000, dueOn, { kind: "payday", flow: "in" });
const paydays = ["2027-01-15", "2027-01-30", "2027-02-15", "2027-02-28", "2027-03-15"].map(pay);
const saving = item("Save → MariBank", 1000, "2026-12-30", {
  key: "saving|s1|2026-12-30",
  id: "s1",
  setAsideTo: "maribank",
});
const shoes = item("Shoes", 2500, "2027-01-10", {
  key: "planned|shoes",
  id: "shoes",
  kind: "planned",
  category: "shopping",
});
const spay = item("SPayLater", 1500, "2027-01-08");
const meralco = item("Meralco", 2000, "2027-01-12");
const items = [...paydays, saving, spay, shoes, meralco];
const ana = { id: "ana", name: "Ana", amount: 2000, dueOn: null };

const money = (over: Partial<Parameters<typeof findShortfall>[0]> = {}) => ({
  start: 6200,
  items,
  today,
  rules: WORKER_RULES,
  ...over,
});
const fixesFor = (over: Partial<Parameters<typeof shortfallFixes>[0]> = {}) => {
  const base = money(over);
  return shortfallFixes({
    ...base,
    shortfall: findShortfall(base)!,
    lines: [],
    lineNames: [],
    pautang: [],
    canSkip: true,
    ...over,
  });
};

describe("findShortfall", () => {
  it("says how much, by when, and which bill starts it", () => {
    const short = findShortfall(money())!;
    expect(short).toMatchObject({
      amount: 1800,
      by: "2027-01-12",
      starts: "2027-01-12",
      ends: "2027-01-15",
      lowest: -800,
      floor: 1000,
    });
    expect(short.cause.name).toBe("Meralco");
    expect(shortfallTitle(short, today)).toBe("₱1,800 short by Jan 12");
    expect(shortfallTitle({ ...short, by: today }, today)).toBe("₱1,800 short today");
  });

  it("is the whole amount on the worst day, when more bills follow the first", () => {
    const short = findShortfall(money({ items: [...items, item("Rent", 3000, "2027-01-14")] }))!;
    expect(short).toMatchObject({ starts: "2027-01-12", by: "2027-01-14", amount: 4800 });
    expect(short.cause.name).toBe("Meralco");
  });

  it("is null when every bill is covered, to the peso", () => {
    expect(findShortfall(money({ start: 8000 }))).toBeNull();
    expect(findShortfall(money({ start: 7999 }))!.amount).toBe(1);
  });

  it("is null when you're only low before payday, with nothing due", () => {
    expect(findShortfall(money({ start: 300, items: paydays }))).toBeNull();
    // …but a bill after that payday still counts.
    const rent = item("Rent", 20000, "2027-01-20");
    expect(findShortfall(money({ start: 300, items: [...paydays, rent] }))).toMatchObject({
      starts: "2027-01-20",
      amount: 6700,
    });
  });

  it("never ends when no money comes in", () => {
    expect(findShortfall(money({ items: [saving, spay, shoes, meralco] }))!.ends).toBeNull();
  });

  it("stops at the next allowance in student mode", () => {
    const rules = { floor: 500, endsOn: "2027-01-11" };
    expect(findShortfall(money({ rules, items: [meralco] }))).toBeNull();
    expect(findShortfall(money({ rules, start: 2700, items: [shoes] }))).toMatchObject({
      amount: 300,
      by: "2027-01-10",
    });
  });
});

describe("shortfallFixes", () => {
  it("puts what covers it first, with what's left to spend a day", () => {
    expect(fixesFor({ pautang: [ana] })).toEqual([
      expect.objectContaining({ kind: "move", id: "shoes", to: "2027-01-15", left: 0, perDay: 60 }),
      expect.objectContaining({ kind: "ask", id: "ana", to: "2027-01-12", left: 0, perDay: 10 }),
      expect.objectContaining({ kind: "skip", id: "s1", dueOn: "2026-12-30", left: 800 }),
    ]);
    expect(fixesFor()[0].until).toBe("2027-01-15");
  });

  it("moves to the first payday that covers it, past one that doesn't", () => {
    // Rent on the 16th takes the whole first pay.
    const rent = item("Rent", 13900, "2027-01-16");
    const phone = { ...shoes, amount: 6000, dueOn: "2027-01-13" };
    const [fix] = fixesFor({ start: 6000, items: [...paydays, phone, rent] });
    expect(fix).toMatchObject({ kind: "move", to: "2027-01-30", left: 0 });
  });

  it("says when a later bill would still be short", () => {
    // Too much for either payday: the 16th stays short whatever moves.
    const rent = item("Rent", 25000, "2027-01-16");
    const [fix] = fixesFor({ start: 6000, items: [...paydays, { ...shoes, amount: 5500 }, rent] });
    expect(fix).toMatchObject({ kind: "move", left: 0, next: { amount: 11500, by: "2027-01-16" } });
  });

  it("offers wants before needs", () => {
    const vitamins = { ...shoes, key: "planned|v", id: "v", category: "health", amount: 2000 };
    expect(fixesFor({ items: [...items, vitamins], start: 8200 }).map((f) => f.id)).toEqual([
      "shoes",
      "v",
      "s1",
    ]);
  });

  it("never moves card bills, savings for a plan, payroll's tax, or what's paid", () => {
    const fixed: Partial<ForecastItem>[] = [
      { name: "Shoes · SPayLater (1 of 3)" },
      { name: "A very long name · SPayLat" },
      { lenderId: "spl", boughtOn: "2027-01-05" },
      { setAsideTo: "maribank" },
      { fromPayroll: true },
      { transactionId: "t1" },
      { kind: "bill" },
    ];
    for (const over of fixed) {
      const list = [...paydays, { ...shoes, ...over }, item("Rent", 9000, "2027-01-12")];
      expect(fixesFor({ items: list, lineNames: ["SPayLater"] })).toEqual([]);
    }
    // A dot of your own is fine.
    const own = { ...shoes, name: "Shoes · for work" };
    const list = [...paydays, own, item("Rent", 5000, "2027-01-12")];
    expect(fixesFor({ items: list, lineNames: ["SPayLater"] })).toHaveLength(1);
  });

  it("leaves out what doesn't help, and skipping before migration 0036", () => {
    // Saved on the payday after the shortfall.
    const later = { ...saving, key: "saving|s1|2027-01-15", dueOn: "2027-01-15" };
    expect(fixesFor({ items: [...paydays, meralco, later], start: 2500 })).toEqual([]);
    expect(fixesFor({ canSkip: false }).map((f) => f.kind)).toEqual(["move"]);
    // Ana's is in the forecast before then already.
    const counted = item("Ana pays you back", 100, "2027-01-06", {
      key: "pautang|ana",
      kind: "pautang",
      flow: "in",
    });
    const kinds = fixesFor({ items: [...items, counted], pautang: [ana] }).map((f) => f.kind);
    expect(kinds).not.toContain("ask");
  });

  it("counts pautang promised for later once, moved up", () => {
    const counted = item("Ana pays you back", 2000, "2027-01-20", {
      key: "pautang|ana",
      kind: "pautang",
      flow: "in",
    });
    const ask = fixesFor({ items: [...items, counted], pautang: [ana] }).find(
      (f) => f.kind === "ask",
    );
    expect(ask).toMatchObject({ left: 0, perDay: 10 });
  });

  it("shows three at most", () => {
    const more = ["a", "b", "c", "d"].map((id) => ({ ...shoes, key: `planned|${id}`, id }));
    expect(fixesFor({ items: [...paydays, ...more], start: 9000 })).toHaveLength(3);
  });

  it("moves to the next allowance in student mode", () => {
    const rules = { floor: 500, endsOn: "2027-01-11" };
    expect(fixesFor({ rules, start: 2700, items: [shoes] })).toEqual([
      expect.objectContaining({ kind: "move", to: "2027-01-11", left: 0 }),
    ]);
  });
});

describe("pautangToAsk", () => {
  it("leaves out what they pay monthly in your name, and people you owe", () => {
    const people = [
      { id: "ana", name: "Ana", balance: 2000, dueOn: "2027-01-02" },
      { id: "flora", name: "Tita Flora", balance: 9500, dueOn: null },
      { id: "ben", name: "Ben", balance: -300, dueOn: null },
    ];
    const plans = [
      {
        personId: "flora",
        payments: [
          { principalPart: 3000, transactionId: "paid" },
          { principalPart: 4500, transactionId: null },
          { principalPart: 4500, transactionId: null },
        ],
      },
    ];
    expect(pautangToAsk(people, plans)).toEqual([
      { id: "ana", name: "Ana", amount: 2000, dueOn: "2027-01-02" },
      { id: "flora", name: "Tita Flora", amount: 500, dueOn: null },
    ]);
  });
});

describe("a skipped payday saving", () => {
  const schedule = { frequency: "twice_monthly" as const, day1: 15, day2: 30 };
  const base = {
    amount: 1000,
    amountVaries: false,
    accountId: null,
    category: null,
    endsOn: null,
    startsOn: "2026-12-01",
    ...schedule,
  };
  const recurring = [
    { ...base, id: "p", kind: "payday" as const, name: "Payday" },
    { ...base, id: "s1", kind: "saving" as const, name: "Save", toAccountId: "maribank" },
  ];
  const dates = (inputs: Partial<Parameters<typeof scheduledItems>[0]>) =>
    scheduledItems({ recurring, billPayments: [], planned: [], ...inputs }, today, "2027-02-01")
      .filter((i) => i.key.startsWith("saving|"))
      .map((i) => i.dueOn);

  it("isn't owed that payday, late or ahead; the others are", () => {
    const all = ["2026-12-15", "2026-12-30", "2027-01-15", "2027-01-30"];
    expect(dates({})).toEqual(all);
    const savingSkips = ["2026-12-30", "2027-01-15"].map((dueOn) => ({
      recurringItemId: "s1",
      dueOn,
    }));
    expect(dates({ savingSkips })).toEqual(["2026-12-15", "2027-01-30"]);
  });

  it("still shows if it was set aside anyway", () => {
    const on = { recurringItemId: "s1", dueOn: "2027-01-15" };
    expect(dates({ savingSkips: [on], billPayments: [{ ...on, transactionId: "t" }] })).toContain(
      "2027-01-15",
    );
  });
});
