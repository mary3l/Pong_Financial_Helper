import { TransactionForm, type InterestToLog, type Prefill } from "@/components/transaction-form";
import { isCategoryFor, type UserCategory } from "@/lib/categories";
import {
  getAccounts,
  getLastInterest,
  getPeopleToPick,
  getSubcategories,
  getUserCategories,
  getTransactions,
  templatesFrom,
} from "@/lib/data";
import { today } from "@/lib/dates";
import { parseAmount } from "@/lib/money";
import { interestToLog, walletInterest } from "@/lib/wallet-interest";
import { Bone, FormSkeleton, PageLoading } from "@/components/skeleton";

type Params = Record<string, string | string[] | undefined>;

/** Reads `?type=lend&direction=borrow&person=<id>`, which opens Add on Lend/Borrow. */
function startLendFrom(params: Params) {
  if (params.type !== "lend") return undefined;
  return {
    direction: params.direction === "borrow" ? ("borrow" as const) : ("lend" as const),
    personId: typeof params.person === "string" ? params.person : null,
  };
}

/** `?type=savings` and `?type=interest` open Add on those shortcuts. */
function startKindFrom(params: Params) {
  return params.type === "savings" || params.type === "interest" ? params.type : undefined;
}

/**
 * Reads `?type=income&amount=…&category=…&account=…&note=…&link=…`, which
 * scheduled items use to open Add filled in. `?account=…` alone (a wallet's
 * + Add) just picks the wallet.
 */
function prefillFrom(params: Params, custom: UserCategory[] = []): Prefill | undefined {
  const get = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value : "";
  };
  const type = get("type");
  // From a wallet's + Add: just the wallet, as an expense to start.
  if (!type && get("account")) {
    return {
      type: "expense",
      amount: null,
      category: null,
      accountId: get("account"),
      note: "",
      link: null,
    };
  }
  if (type !== "expense" && type !== "income") return undefined;
  const amount = parseAmount(get("amount"));
  const category = get("category");
  const link = get("link");
  return {
    type,
    amount: amount > 0 ? amount : null,
    category: isCategoryFor(type, category, custom) ? category : null,
    accountId: get("account") || null,
    note: get("note").slice(0, 120),
    link: /^[0-9a-f-]{36}\|\d{4}-\d{2}-\d{2}$/i.test(link) ? link : null,
  };
}

// Loads wallets and recent templates for Add. Reads the session, so render
// it inside <Suspense>.
export async function AddTransaction({
  mode,
  searchParams,
}: {
  mode: "modal" | "page";
  searchParams?: Promise<Params>;
}) {
  const [accounts, recent, people, subcategories, customCategories, params, lastInterest] =
    await Promise.all([
      getAccounts(),
      getTransactions({ limit: 60 }),
      getPeopleToPick(),
      getSubcategories(),
      getUserCategories(),
      searchParams ?? Promise.resolve<Params>({}),
      getLastInterest(),
    ]);
  const templates = templatesFrom(recent, new Set(accounts.map((a) => a.id)));
  // Add › Interest: each wallet with a rate, filled in as Money's "+ Add interest" is.
  const day = today();
  const { accrued } = walletInterest(accounts, lastInterest, day);
  const interest: Record<string, InterestToLog> = Object.fromEntries(
    Object.entries(accrued).map(([id, estimate]) => [
      id,
      {
        estimate,
        toLog: interestToLog(
          accounts.find((a) => a.id === id)!,
          estimate,
          day,
        ),
      },
    ]),
  );

  return (
    <TransactionForm
      accounts={accounts}
      templates={templates}
      today={day}
      mode={mode}
      prefill={prefillFrom(params, customCategories)}
      people={people}
      startSplit={params.split === "1"}
      startLend={startLendFrom(params)}
      startKind={startKindFrom(params)}
      interest={interest}
      subcategories={subcategories}
      customCategories={customCategories}
    />
  );
}

/** Shaped like the add screen: the amount, the type chips and the keypad. */
export function AddTransactionSkeleton() {
  return (
    <PageLoading className="flex flex-col gap-3 p-5 lg:flex-row lg:gap-7 lg:p-7">
      <div aria-hidden="true" className="flex flex-1 flex-col gap-3">
        <div className="flex gap-2">
          <Bone className="h-10 w-24 rounded-full" />
          <Bone className="h-10 w-24 rounded-full" />
          <Bone className="h-10 w-24 rounded-full" />
        </div>
        <Bone className="mx-auto my-3 h-14 w-48 rounded-xl" />
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: 12 }, (_, i) => (
            <Bone key={i} className="h-14 rounded-2xl" />
          ))}
        </div>
      </div>
      <FormSkeleton fields={3} className="hidden flex-1 lg:flex" />
    </PageLoading>
  );
}
