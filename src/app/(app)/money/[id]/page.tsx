import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ScrollHere } from "@/components/bill-items";
import { LogButton } from "@/components/log-button";
import {
  getAccounts,
  getInstallmentPlans,
  getPeople,
  getScheduledFor,
  getSplitsPaidWith,
  getTransactionDates,
  getUnbilledPurchases,
  installmentInputs,
} from "@/lib/data";
import { addDays, formatShortDay, isValidDate, today as getToday } from "@/lib/dates";
import { scheduledItems, sortItems } from "@/lib/forecast";
import { bnplFirstDue, dueText, misdatedPlans, statementFor } from "@/lib/installments";
import { BILL_ITEMS_ID, UNDO_BILL_DAYS, lastPaidBill, oneBill } from "@/lib/line-bills";
import { formatPeso, isDebt, isSpendable, paysInPesos, roundCents } from "@/lib/money";
import { offBill } from "@/lib/off-bill";
import { nextOccurrence } from "@/lib/schedule";
import { readPage, toSplitBill, type SplitBill } from "@/lib/splits";
import {
  AccountActions,
  AssignPlanButton,
  DeleteLoanForGood,
  EditPlanButton,
  FixBillDatesButton,
  RemovePlanButton,
  TheyPaidButton,
  UndoBillButton,
  UpcomingPayments,
} from "./account-actions";
import { AddPurchasesButton, AddSplitsButton } from "./add-splits";
import { BillItem } from "./bill-item";
import { WalletActivity } from "./wallet-activity";
import { FormSkeleton, PageLoading } from "@/components/skeleton";
import { Why } from "@/components/why";

export const metadata = { title: "Account · Pong Money" };

// Design canvas 4.2 (SPayLater detail) and the same view for a loan: what
// you owe, the next bill with Pay, active plans and upcoming payments.
// A wallet (cash, bank, e-wallet) shows its ins and outs per kinsenas instead.
export default function AccountPage({ params, searchParams }: PageProps<"/money/[id]">) {
  return (
    <div className="flex flex-col gap-4 lg:max-w-3xl">
      <Link href="/money" className="flex h-11 w-fit items-center font-extrabold text-sea-dark">
        ‹ Money
      </Link>
      <Suspense
        fallback={
          <PageLoading>
            <FormSkeleton fields={4} />
          </PageLoading>
        }
      >
        <Account params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Account({ params, searchParams }: PageProps<"/money/[id]">) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // Read the clock only at request time (Cache Components).
  await connection();
  const today = getToday();
  const [accounts, plans, splits, people] = await Promise.all([
    getAccounts({ includeArchived: true }),
    getInstallmentPlans(id),
    getSplitsPaidWith(id),
    getPeople({ includeArchived: true }),
  ]);
  const account = accounts.find((a) => a.id === id);
  if (account && isSpendable(account.type)) {
    const p =
      typeof query.p === "string" && isValidDate(query.p) && query.p <= today ? query.p : today;
    return <WalletActivity account={account} date={p} today={today} page={readPage(query.page)} />;
  }
  if (!account || !isDebt(account.type)) notFound();

  const owed = Math.max(0, roundCents(-account.balance));
  // Plans a split bill made: the whole bill is on the credit line, but only your share is yours.
  const splitOfPlan = new Map<string, SplitBill>();
  for (const [splitId, records] of splits) {
    const plan = plans.find((p) => p.sourceTxnId && records.some((r) => r.id === p.sourceTxnId));
    if (plan) splitOfPlan.set(plan.id, toSplitBill(splitId, records));
  }
  // In what you owe, but on no bill yet: splits saved before they made a plan, and purchases no plan was made from.
  const billedTxns = new Set(plans.flatMap((p) => (p.sourceTxnId ? [p.sourceTxnId] : [])));
  const off = offBill({
    owed,
    plans,
    splits,
    purchases:
      account.type === "credit_line" ? await getUnbilledPurchases(account.id, billedTxns) : [],
    line: account,
    today,
  });
  const notOnBill = off.splits;
  const notOnBillTotal = roundCents(notOnBill.reduce((s, b) => s + b.total, 0));
  const notOnBillDue = [...new Set(notOnBill.map((b) => b.dueOn))];
  const planOfPayment = new Map(plans.flatMap((p) => p.payments.map((x) => [x.id, p.id] as const)));
  // Someone else's plans on this line (Tita Flora used your Atome): who pays each payment.
  const personName = new Map(people.map((p) => [p.id, p.name]));
  const payerOf = (paymentId: string) => {
    const personId = plans.find((p) => p.id === planOfPayment.get(paymentId))?.personId;
    return personId ? { id: personId, name: personName.get(personId) ?? "Someone" } : null;
  };
  // Unpaid installments, late ones first, as forecast items for Pay.
  // On a credit line, also what you plan to buy on it (Plan › Scheduled), on the bill it lands on.
  const planned =
    account.type === "credit_line"
      ? (await getScheduledFor(account.id, today, 90)).filter((i) => i.boughtOn && !i.transactionId)
      : [];
  const upcoming = sortItems([
    ...scheduledItems(
      {
        recurring: [],
        billPayments: [],
        planned: [],
        installments: installmentInputs(plans).filter((p) => !p.transactionId),
      },
      today,
      "9999-12-31",
    ),
    ...planned,
  ]);
  // One bill per due date: everything due that day, like the provider's monthly statement.
  const bills = [...new Set(upcoming.map((p) => p.dueOn))].map((dueOn) => {
    const items = upcoming.filter((p) => p.dueOn === dueOn);
    return { dueOn, items, total: roundCents(items.reduce((sum, p) => sum + (p.amount ?? 0), 0)) };
  });
  const next = upcoming.find((p) => !p.boughtOn);
  // The bill with the next real payment (one with only planned purchases waits until you buy them).
  const nextDue = bills.find((b) => b.dueOn === next?.dueOn);
  const nextBill = nextDue?.items ?? [];
  const nextTotal = nextDue?.total ?? 0;
  // Pay is for your part; each person pays theirs. Something you haven't bought yet isn't on it.
  const nextMine = nextBill.filter((p) => !payerOf(p.id) && !p.boughtOn);
  // A salary loan: your office takes its payments from your pay, so there's nothing to pay here.
  const fromPay = plans.some((p) => p.kind === "loan" && p.payBy === "salary");
  const nextTheirs = [
    ...new Map(
      nextBill.flatMap((p) => {
        const payer = payerOf(p.id);
        return payer ? [[payer.id, payer] as const] : [];
      }),
    ).values(),
  ].map((payer) => {
    const items = nextBill.filter((p) => payerOf(p.id)?.id === payer.id);
    return {
      ...payer,
      ids: items.map((p) => p.id),
      total: roundCents(items.reduce((sum, p) => sum + (p.amount ?? 0), 0)),
    };
  });
  const credit = account.type === "credit_line";
  // Installments: a credit line's plans of more than one payment with something left to pay. One-payment
  // bills are only under Bills by due date, so nothing shows twice. Paid ones stay in Activity.
  const listed = credit
    ? plans.filter((p) => p.months > 1 && p.payments.some((x) => !x.transactionId))
    : plans;
  // The bill you paid in the last few days, to undo in one tap. Only your part; the latest due are enough.
  const myPaid = credit
    ? plans
        .filter((p) => !p.personId)
        .flatMap((p) => p.payments)
        .filter((p) => p.transactionId)
        .sort((a, b) => b.dueOn.localeCompare(a.dueOn))
        .slice(0, 100)
    : [];
  const paidBill = lastPaidBill(
    myPaid,
    await getTransactionDates(myPaid.map((p) => p.transactionId!)),
    addDays(today, -UNDO_BILL_DAYS),
  );
  const planOf = (paymentId: string) => plans.find((p) => p.id === planOfPayment.get(paymentId));
  const editPlan = (plan: (typeof plans)[number], wide = false) => {
    const unpaid = plan.payments.filter((p) => !p.transactionId);
    return (
      <EditPlanButton
        id={plan.id}
        name={plan.name}
        lineName={account.name}
        byHand={!plan.sourceTxnId}
        wide={wide}
        unpaid={
          unpaid.length
            ? {
                count: unpaid.length,
                amount: unpaid[0].amount,
                dueOn: unpaid[0].dueOn,
                fee: unpaid[0].feePart,
                principal: unpaid[0].principalPart,
              }
            : null
        }
      />
    );
  };
  // Remove takes the purchase with it when nothing on its bill is paid (see removePlan).
  const deletesPurchase = (plan: (typeof plans)[number]) =>
    plan.kind === "bnpl" &&
    Boolean(plan.sourceTxnId) &&
    !splitOfPlan.has(plan.id) &&
    plan.payments.every((x) => !x.transactionId);
  // What you owe that no upcoming payment covers yet.
  const unscheduled = Math.max(
    0,
    roundCents(
      owed -
        plans
          .flatMap((p) => p.payments)
          .filter((p) => !p.transactionId)
          .reduce((sum, p) => sum + p.principalPart, 0),
    ),
  );
  const unbilled = off.purchases;
  const unbilledTotal = roundCents(unbilled.reduce((s, t) => s + t.amount, 0));
  const unbilledDue = [...new Set(unbilled.map((t) => t.dueOn))];
  // A loan's interest isn't in its balance until you pay it, so the card adds what's ahead to show the whole amount.
  const unpaidPayments = plans.flatMap((p) => p.payments).filter((p) => !p.transactionId);
  const interestLeft = roundCents(unpaidPayments.reduce((sum, p) => sum + p.feePart, 0));
  const leftToPay = roundCents(owed + interestLeft);
  const defaultDue = account.dueDay
    ? nextOccurrence({ frequency: "monthly", day1: account.dueDay, day2: null }, today)
    : addDays(today, 30);
  // When each item still to pay was bought: two with the same name and price are told apart by it.
  const purchaseDates = credit
    ? await getTransactionDates(
        plans.flatMap((p) =>
          p.sourceTxnId && p.payments.some((x) => !x.transactionId) ? [p.sourceTxnId] : [],
        ),
      )
    : new Map<string, string>();
  // Purchases on the wrong bill for the cutoff: logged before it was saved, when Pong had to guess.
  const misdated =
    credit && account.cutoffDay && account.dueDay
      ? misdatedPlans(plans, purchaseDates, account, today)
      : [];
  // With a cutoff day: when this statement closes, and which bill a purchase today lands on.
  const cutoff =
    credit && account.cutoffDay && account.dueDay
      ? {
          closes: statementFor(today, account.cutoffDay),
          due: bnplFirstDue(today, account.dueDay, account.cutoffDay),
        }
      : null;

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="font-display text-3xl font-semibold break-words">{account.name}</h1>
          <span className="text-sm text-muted">
            {credit
              ? `Buy now, pay later${account.dueDay ? ` · bill due every ${ordinal(account.dueDay)}` : ""}${account.cutoffDay ? ` · cuts off every ${ordinal(account.cutoffDay)}` : ""}`
              : "Loan"}
            {account.archived && " · archived"}
          </span>
        </div>
        <AccountActions
          account={account}
          loan={
            credit
              ? undefined
              : {
                  // Someone else's too: what they owe you follows its new terms.
                  plan: plans.find((p) => p.kind === "loan") ?? null,
                  paidBy: (() => {
                    const theirs = plans.find((p) => p.kind === "loan")?.personId;
                    return theirs ? (personName.get(theirs) ?? "They") : null;
                  })(),
                  wallets: accounts.filter((a) => paysInPesos(a) && !a.archived),
                  today,
                }
          }
          startEditing={query.edit === "1"}
        />
      </div>

      {cutoff && (
        <p className="-mt-1 rounded-xl bg-sea-tint px-4 py-2.5 text-sm leading-snug">
          {cutoff.closes === today
            ? "Statement closes today. "
            : `Statement closes ${formatShortDay(cutoff.closes, today)} (${dueText(cutoff.closes, today).replace("Due ", "").toLowerCase()}). `}
          Buy now and you pay on <strong>{formatShortDay(cutoff.due, today)}</strong>; after the
          cutoff, it waits for the{" "}
          {formatShortDay(
            bnplFirstDue(addDays(cutoff.closes, 1), account.dueDay!, account.cutoffDay!),
            today,
          )}{" "}
          bill.
        </p>
      )}

      {misdated.length > 0 && (
        <section
          aria-label="On the wrong bill"
          className="flex flex-col gap-2 rounded-2xl bg-sun-tint px-4 py-3.5"
        >
          <p className="text-sm leading-snug">
            <strong>
              {misdated.length === 1 ? "This is" : `These ${misdated.length} are`} on the wrong bill
            </strong>{" "}
            for your cutoff on the {ordinal(account.cutoffDay!)}. Logged before the cutoff was
            saved, I had to guess.
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {misdated.map((m) => (
              <li key={m.planId}>
                <strong>{m.name}</strong>, bought {formatShortDay(m.purchasedOn, today)}: the{" "}
                {formatShortDay(m.to, today)} bill, not {formatShortDay(m.from, today)}
              </li>
            ))}
          </ul>
          <FixBillDatesButton lineId={account.id} count={misdated.length} />
        </section>
      )}

      <section className="flex flex-col gap-2 rounded-3xl bg-sea p-6 text-white">
        {credit && account.creditLimit ? (
          <>
            <div className="flex justify-between text-sm font-bold text-sea-text">
              <span>USED</span>
              <span>LIMIT</span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-display text-4xl font-semibold">{formatPeso(owed)}</span>
              <span className="font-display text-xl font-semibold">
                {formatPeso(account.creditLimit)}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Credit used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, Math.round((owed / account.creditLimit) * 100))}
              className="h-2.5 overflow-hidden rounded-full bg-sea-deep"
            >
              <div
                className="h-full rounded-full bg-sun"
                style={{ width: `${Math.min(100, (owed / account.creditLimit) * 100)}%` }}
              />
            </div>
            <span className="text-sm text-sea-text">
              Available: {formatPeso(Math.max(0, account.creditLimit - owed))}
            </span>
          </>
        ) : !credit && interestLeft > 0 ? (
          <>
            <h2 className="text-sm font-bold text-sea-text">LEFT TO PAY</h2>
            <span className="font-display text-4xl font-semibold">{formatPeso(leftToPay)}</span>
            <span className="text-sm text-sea-text">
              {formatPeso(owed)} loan + {formatPeso(interestLeft)} interest ·{" "}
              {unpaidPayments.length} payment
              {unpaidPayments.length === 1 ? "" : "s"} left
            </span>
          </>
        ) : (
          <>
            <h2 className="text-sm font-bold text-sea-text">YOU STILL OWE</h2>
            <span className="font-display text-4xl font-semibold">{formatPeso(owed)}</span>
            <span className="text-sm text-sea-text">
              {credit ? "No limit saved" : "Principal left. Interest is counted as you pay."}
            </span>
          </>
        )}
      </section>

      {next && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3.5">
          <div className="flex flex-col">
            <span
              className={`text-footnote font-bold ${next.dueOn < today ? "text-coral-text" : "text-muted"}`}
            >
              {fromPay ? (
                <>Next payment · last payday of {formatMonthYear(next.dueOn)}</>
              ) : (
                <>
                  Next bill · {formatShortDay(next.dueOn, today)} · {dueText(next.dueOn, today)}
                  {nextBill.length > 1 && ` · ${nextBill.length} items`}
                </>
              )}
            </span>
            <span className="font-display text-2xl font-semibold">{formatPeso(nextTotal)}</span>
          </div>
          {fromPay ? (
            <Link
              href="/payroll"
              className="flex h-11 items-center rounded-full bg-sea-tint px-4 text-sm font-extrabold text-sea-dark"
            >
              Taken from your pay
            </Link>
          ) : (
            nextMine.length > 0 && (
              <LogButton item={oneBill(nextMine, account.name)} accounts={accounts} look="bill" />
            )
          )}
          {nextTheirs.map((t) => (
            <div
              key={t.id}
              className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line-soft pt-2.5"
            >
              <span className="min-w-0 flex-1 basis-40 text-sm">
                <strong>{t.name}</strong> pays {formatPeso(t.total)} of this bill
              </span>
              <TheyPaidButton ids={t.ids} label={`${t.name} paid`} />
            </div>
          ))}
        </section>
      )}
      {paidBill && (
        <section
          aria-label="Bill you paid"
          className="flex items-center justify-between gap-3 rounded-2xl bg-card px-4 py-2.5"
        >
          <span className="flex min-w-0 flex-col">
            <span className="font-bold">
              {formatShortDay(paidBill.dueOn, today)} bill · {formatPeso(paidBill.total)} paid
            </span>
            <span className="text-footnote text-muted">
              {paidBill.paidOn === today ? "Today" : formatShortDay(paidBill.paidOn, today)} ·{" "}
              {paidBill.ids.length} {paidBill.ids.length === 1 ? "item" : "items"}
            </span>
          </span>
          <UndoBillButton ids={paidBill.ids} name={account.name} />
        </section>
      )}
      {!fromPay && (
        <div className="-mt-3">
          <Why question="Why isn't paying this counted as spending?">
            You logged the expense when you {credit ? "bought the item" : "spent the money"}. Paying
            only moves money from your wallet to {account.name}. Only the fee or interest part is a
            new expense.
          </Why>
        </div>
      )}

      {credit && !account.archived && (
        <UpcomingPayments
          account={account}
          unscheduled={unscheduled}
          defaultDue={defaultDue}
          today={today}
          startOpen={query.add === "upcoming"}
        />
      )}

      {(!credit || listed.length > 0 || !plans.length) && (
        <section aria-labelledby="plans-heading" className="flex flex-col gap-2">
          <h2 id="plans-heading" className="font-display text-xl font-semibold">
            {credit ? "Installments" : "Payment plan"}
          </h2>
          <ul className="flex flex-col rounded-2xl bg-card px-4 py-1.5">
            {listed.map((plan) => {
              const unpaid = plan.payments.filter((p) => !p.transactionId);
              const paidCount = plan.months - unpaid.length;
              const each = plan.payments[0]?.amount ?? 0;
              const payer = plan.personId ? (personName.get(plan.personId) ?? "Someone") : null;
              const left = roundCents(unpaid.reduce((sum, p) => sum + p.principalPart, 0));
              return (
                <li
                  key={plan.id}
                  className="flex flex-col gap-2 border-b border-line-soft py-2.5 last:border-0"
                >
                  {/* Name and details get the width; the amount and Remove stack on the right. */}
                  <div className="flex items-start gap-3">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-bold break-words">{plan.name}</span>
                      <span className="text-footnote text-muted">
                        {plan.months === 1 ? "One payment" : `${plan.months} months`} · {paidCount}{" "}
                        of {plan.months} paid
                        {plan.feeTotal > 0 && ` · fees ${formatPeso(plan.feeTotal)}`}
                        {splitOfPlan.has(plan.id) && ` · split bill`}
                      </span>
                      {payer && plan.personId && (
                        <Link
                          href={`/money/people/${plan.personId}`}
                          className="w-fit text-footnote font-extrabold text-sea-dark"
                        >
                          {payer} pays this · not in your forecast
                        </Link>
                      )}
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <span className="font-display text-lg font-semibold whitespace-nowrap">
                        {formatPeso(each)}
                        {plan.months > 1 && <span className="text-sm text-muted">/mo</span>}
                      </span>
                      <span className="flex items-center">
                        {plan.kind === "bnpl" && editPlan(plan)}
                        <RemovePlanButton
                          id={plan.id}
                          name={plan.name}
                          deletesPurchase={deletesPurchase(plan)}
                        />
                      </span>
                    </span>
                  </div>
                  {!payer && !splitOfPlan.has(plan.id) && left > 0 && (
                    <AssignPlanButton
                      planId={plan.id}
                      name={plan.name}
                      left={left}
                      interest={roundCents(unpaid.reduce((sum, p) => sum + p.feePart, 0))}
                      loan={
                        plan.kind === "loan"
                          ? { movesMoney: Boolean(plan.sourceTxnId) && paidCount === 0 }
                          : null
                      }
                      people={people.map((p) => ({ id: p.id, name: p.name }))}
                    />
                  )}
                </li>
              );
            })}
            {!listed.length && (
              <li className="py-3 text-sm text-muted">
                {plans.length
                  ? "Nothing left to pay."
                  : credit
                    ? "No plans yet. Log a purchase with + and pay with this credit line, or add a bill you expect with + Upcoming payment."
                    : "No payments scheduled."}
              </li>
            )}
          </ul>
        </section>
      )}

      {credit && notOnBill.length > 0 && (
        <section aria-labelledby="splits-heading" className="flex flex-col gap-2">
          <h2 id="splits-heading" className="font-display text-xl font-semibold">
            Split bills not on a bill yet
          </h2>
          <div className="flex flex-col gap-3 rounded-2xl bg-card px-4 py-3.5">
            <p className="text-sm leading-snug text-muted">
              You split {notOnBill.length === 1 ? "this" : `these ${notOnBill.length}`} with{" "}
              {account.name} before splits went on its bill. {formatPeso(notOnBillTotal)} is in what
              you owe, but not on a bill or in your forecast yet.
            </p>
            <ul className="flex flex-col gap-3">
              {notOnBill.map((split) => (
                <li key={split.splitId} className="flex flex-col gap-2">
                  <span className="flex flex-col">
                    <span className="truncate font-bold">{split.title}</span>
                    <span className="text-footnote text-muted">
                      {formatShortDay(split.occurredOn, today)} · split with {split.others.length} ·
                      goes on the {formatShortDay(split.dueOn, today)} bill
                    </span>
                  </span>
                  <SplitBreakdown split={split} />
                </li>
              ))}
            </ul>
            <AddSplitsButton
              splitIds={notOnBill.map((b) => b.splitId)}
              label={
                notOnBillDue.length === 1
                  ? `Add ${notOnBill.length === 1 ? "it" : `all ${notOnBill.length}`} to the ${formatShortDay(notOnBillDue[0], today)} bill · ${formatPeso(notOnBillTotal)}`
                  : `Add all ${notOnBill.length} to their bills · ${formatPeso(notOnBillTotal)}`
              }
            />
          </div>
        </section>
      )}

      {unbilled.length > 0 && (
        <section aria-labelledby="unbilled-heading" className="flex flex-col gap-2">
          <h2 id="unbilled-heading" className="font-display text-xl font-semibold">
            Not on a bill yet
          </h2>
          <div className="flex flex-col gap-3 rounded-2xl bg-card px-4 py-3.5">
            <ul className="flex flex-col">
              {unbilled.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-3 border-b border-line-soft py-2.5 last:border-0"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-bold">{t.name}</span>
                    <span className="text-footnote text-muted">
                      {formatShortDay(t.occurredOn, today)} · {formatShortDay(t.dueOn, today)} bill
                    </span>
                  </span>
                  <span className="font-display text-lg font-semibold">{formatPeso(t.amount)}</span>
                </li>
              ))}
            </ul>
            <AddPurchasesButton
              lineId={account.id}
              ids={unbilled.map((t) => t.id)}
              label={
                unbilledDue.length === 1
                  ? `Add ${unbilled.length === 1 ? "it" : `all ${unbilled.length}`} to the ${formatShortDay(unbilledDue[0], today)} bill · ${formatPeso(unbilledTotal)}`
                  : `Add all ${unbilled.length} to their bills · ${formatPeso(unbilledTotal)}`
              }
            />
          </div>
        </section>
      )}

      {bills.length > 0 && (
        <section aria-labelledby={BILL_ITEMS_ID} className="flex flex-col gap-2">
          <ScrollHere id={BILL_ITEMS_ID} />
          <h2 id={BILL_ITEMS_ID} className="scroll-mt-4 font-display text-xl font-semibold">
            {credit ? "Bills by due date" : "Upcoming payments"}
          </h2>
          {bills.map((bill) => (
            <section
              key={bill.dueOn}
              aria-label={`${formatShortDay(bill.dueOn, today)} bill`}
              className="flex flex-col rounded-2xl bg-card px-4 py-1.5"
            >
              {/* The total only when it adds up more than one item: one item's amount is on its row. */}
              <div className="flex items-baseline justify-between gap-3 border-b border-line-soft py-2.5">
                <span className="flex items-baseline gap-2">
                  <span className="font-display text-lg font-semibold">
                    {formatShortDay(bill.dueOn, today)}
                  </span>
                  <span
                    className={`text-footnote ${bill.dueOn < today && !fromPay ? "font-bold text-coral-text" : "text-muted"}`}
                  >
                    {fromPay
                      ? `from the last payday of ${formatMonthYear(bill.dueOn)}`
                      : dueText(bill.dueOn, today)}
                  </span>
                </span>
                {bill.items.length > 1 && (
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-footnote text-muted">Total</span>
                    <span className="font-display text-xl font-semibold">
                      {formatPeso(bill.total)}
                    </span>
                  </span>
                )}
              </div>
              <ul className="flex flex-col">
                {bill.items.map((item) => {
                  const split = splitOfPlan.get(planOfPayment.get(item.id) ?? "");
                  const payer = payerOf(item.id);
                  const plan = planOf(item.id);
                  // A one-payment bill is only here, so it's edited here.
                  const single = credit && plan?.months === 1 ? plan : null;
                  // On a credit line, one line each: what you can do with it is a tap away.
                  if (credit && !item.boughtOn) {
                    const bought = plan?.sourceTxnId && purchaseDates.get(plan.sourceTxnId);
                    return (
                      <li key={item.key} className="border-b border-line-soft last:border-0">
                        <BillItem
                          name={item.name}
                          meta={[
                            bought
                              ? `Bought ${formatShortDay(bought, today)}`
                              : !plan?.sourceTxnId && "Added by hand",
                            split &&
                              `Split bill, ${split.others.length + (split.mine ? 1 : 0)} people`,
                            payer && `${payer.name} pays this`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          where={`On the ${formatShortDay(bill.dueOn, today)} ${account.name} bill`}
                          amount={item.amount ?? 0}
                        >
                          {split && <SplitBreakdown split={split} />}
                          {payer ? (
                            <span className="flex justify-center">
                              <TheyPaidButton ids={[item.id]} label="They paid" />
                            </span>
                          ) : (
                            <LogButton
                              item={oneBill([item], item.name)}
                              accounts={accounts}
                              label="Pay only this"
                              look="wide"
                            />
                          )}
                          {single ? (
                            <div className="grid grid-cols-2 gap-2">
                              {editPlan(single, true)}
                              <RemovePlanButton
                                id={single.id}
                                name={single.name}
                                deletesPurchase={deletesPurchase(single)}
                                wide
                              />
                            </div>
                          ) : (
                            <p className="text-center text-footnote text-muted">
                              Paid over {plan?.months} months. Edit or remove it under Installments.
                            </p>
                          )}
                        </BillItem>
                      </li>
                    );
                  }
                  return (
                    <li
                      key={item.key}
                      className="flex flex-col gap-2 border-b border-line-soft py-2.5 last:border-0"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate font-bold">{item.name}</span>
                          {payer && (
                            <span className="text-footnote font-bold text-sea-dark">
                              {payer.name} pays this
                            </span>
                          )}
                          {item.boughtOn && (
                            <span className="text-footnote text-muted">
                              {item.kind === "planned" ? "Planned" : "Repeating bill"} ·{" "}
                              {item.boughtOn < today ? "bought" : "buying"}{" "}
                              {formatShortDay(item.boughtOn, today)}
                            </span>
                          )}
                        </span>
                        <span className="font-display text-lg font-semibold">
                          {formatPeso(item.amount ?? 0)}
                        </span>
                        {item.boughtOn ? (
                          // Not bought yet: once you do, log it with + on this line and remove the plan.
                          <Link
                            href={`/plan/scheduled?edit=${item.id}`}
                            aria-label={`Edit ${item.name}`}
                            className="flex h-11 shrink-0 items-center rounded-full px-3 text-footnote font-extrabold text-sea-dark hover:bg-mint"
                          >
                            Edit
                          </Link>
                        ) : payer ? (
                          <TheyPaidButton ids={[item.id]} label="They paid" />
                        ) : fromPay ? (
                          // Paid when you log that payday: Pay here would pay it twice.
                          <span className="shrink-0 text-footnote font-bold text-muted">
                            From pay
                          </span>
                        ) : (
                          <LogButton item={item} accounts={accounts} />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {credit ? (
            <Why question="What goes on each bill?">
              {`A purchase you log with + lands on the bill it's due with, and that bill's total goes up. So does one you plan in Plan › Bills › Manage with Paid from ${account.name}, by its statement cutoff. All of these are in your forecast and Safe to spend${plans.some((p) => p.personId) ? ", except what someone else pays: their money goes straight to the bill" : ""}.`}
            </Why>
          ) : (
            <p className="text-xs text-muted">
              {fromPay
                ? "Your office takes each one from your pay. Logging that payday pays it."
                : "All of these are in your forecast and Safe to spend."}
            </p>
          )}
        </section>
      )}

      {!credit && <DeleteLoanForGood account={account} />}
    </>
  );
}

/** Under a bill item that's a split: the whole bill on the credit line, and the part that's yours. */
function SplitBreakdown({ split }: { split: SplitBill }) {
  const mine = split.mine?.amount ?? 0;
  return (
    <Link
      href={`/activity/split/${split.splitId}`}
      className="flex flex-col rounded-xl bg-mint px-3.5 py-1 hover:bg-sea-tint"
    >
      <span className="flex items-center justify-between gap-3 border-b border-line-soft py-2">
        <span className="text-sm font-bold">Total bill</span>
        <span className="font-display text-lg font-semibold">{formatPeso(split.total)}</span>
      </span>
      <span className="flex items-center justify-between gap-3 py-2">
        <span className="flex flex-col">
          <span className="text-sm font-bold">My share</span>
          <span className="text-xs text-muted">
            The other {formatPeso(roundCents(split.total - mine))} is pautang
          </span>
        </span>
        <span className="font-display text-lg font-semibold text-sea-dark">{formatPeso(mine)}</span>
      </span>
    </Link>
  );
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** "December 2026" for 2026-12-15. */
function formatMonthYear(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
