import Link from "next/link";
import { Suspense } from "react";
import { signOut } from "@/app/actions";
import { DisplayNameForm } from "@/components/display-name-form";
import { NotifySetup } from "@/components/notify-setup";
import { ChevronIcon } from "@/components/icons";
import { ThemePicker } from "@/components/theme";
import { WidgetSetup } from "@/components/widget-setup";
import { StudentSwitch } from "@/components/student-switch";
import { getCurrentUser, getStudentMode } from "@/lib/auth";
import { upcomingAllowance } from "@/lib/student";
import {
  getUserCategories,
  getBudgets,
  getPushSetup,
  getRecurringItems,
  getWidgetKey,
} from "@/lib/data";
import { formatShortDay, today } from "@/lib/dates";
import { formatPeso } from "@/lib/money";
import { describeSchedule, hasOwnAmounts } from "@/lib/schedule";
import { Bone } from "@/components/skeleton";

export const metadata = { title: "Settings & tools · Pong Money" };

// Design canvas 3.4, opened from the avatar on Home. Rows for later phases
// are listed so the shape of the app is visible, marked "Soon".
export default function SettingsPage() {
  return (
    <div className="flex flex-col gap-6 lg:max-w-3xl">
      <h1 className="font-display text-3xl font-semibold">Settings &amp; tools</h1>

      <Group title="PLANNING">
        <Suspense
          fallback={
            <li className="flex h-[68px] items-center border-b border-line-soft">
              <Bone className="h-4 w-40" />
            </li>
          }
        >
          <StudentRow />
        </Suspense>
        <Suspense fallback={<Row title="Payday & bills" href="/settings/payday" />}>
          <PaydayRow />
        </Suspense>
        <Row
          title="Scheduled income & expenses"
          detail="Payroll, allowance, rent, tuition: once or on repeat"
          href="/plan/scheduled"
        />
        <Suspense fallback={<Row title="Budgets" href="/plan/budgets" />}>
          <BudgetsRow />
        </Suspense>
        <Suspense fallback={<Row title="Categories" href="/settings/categories" />}>
          <CategoriesRow />
        </Suspense>
        <Row
          title="Can I afford this?"
          detail="Test a purchase against your forecast"
          href="/afford"
        />
        <Row
          title="Goals (sinking funds)"
          detail="Set money aside for an emergency fund or a new laptop"
          soon
        />
      </Group>

      <Group title="DEBTS & COMMITMENTS">
        <Row title="Utang / Pautang & split bills" detail="Who owes whom" href="/money/people" />
        <Row
          title="Installments & loans"
          detail="SPayLater, Atome, SLoan, MariLoan"
          href="/money"
        />
        <Row title="Paluwagan" soon />
      </Group>

      <Group title="TOOLS">
        <Row
          title="Wallets, BNPL & loans"
          detail="Cash, banks, e-wallets and what you owe"
          href="/money"
        />
        <Row title="Grocery mode" detail="Scan as you shop and stay in budget" href="/grocery" />
        <Row title="Compare prices" detail="Price per ml, g or piece" href="/compare" />
        <Row title="Insights" detail="Is your spending going up or down?" href="/insights" />
        <Suspense fallback={null}>
          <PayRow />
        </Suspense>
        <Row title="Import CSV · Export · Backup" soon />
      </Group>

      <section className="flex flex-col gap-4 rounded-3xl bg-card p-6">
        <h2 className="font-display text-xl font-semibold">Notifications</h2>
        <Suspense fallback={<SettingsBlockSkeleton lines={3} />}>
          <Notifications />
        </Suspense>
      </section>

      <section className="flex flex-col gap-4 rounded-3xl bg-card p-6">
        <h2 className="font-display text-xl font-semibold">Home screen widget</h2>
        <Suspense fallback={<SettingsBlockSkeleton lines={3} />}>
          <Widget />
        </Suspense>
      </section>

      <section className="flex flex-col gap-4 rounded-3xl bg-card p-6">
        <h2 className="font-display text-xl font-semibold">Appearance</h2>
        <ThemePicker />
      </section>

      <section className="flex flex-col gap-4 rounded-3xl bg-card p-6">
        <h2 className="font-display text-xl font-semibold">Profile</h2>
        <Suspense fallback={<SettingsBlockSkeleton lines={2} />}>
          <Profile />
        </Suspense>
      </section>

      <section className="flex flex-col gap-4 rounded-3xl bg-card p-6">
        <h2 className="font-display text-xl font-semibold">Account</h2>
        <Suspense fallback={<Bone className="h-6 w-56 max-w-full" />}>
          <SignedInAs />
        </Suspense>
        <form action={signOut}>
          <button
            type="submit"
            className="h-12 rounded-[18px] border-2 border-line px-5 font-bold text-ink hover:bg-mint"
          >
            Sign out
          </button>
        </form>
      </section>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[13px] font-extrabold text-muted">{title}</h2>
      <ul className="flex flex-col rounded-[20px] bg-card px-4 py-1">{children}</ul>
    </section>
  );
}

function Row({
  title,
  detail,
  href,
  soon = false,
}: {
  title: string;
  detail?: string;
  href?: string;
  soon?: boolean;
}) {
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`font-bold ${soon ? "text-muted" : ""}`}>{title}</span>
        {detail && <span className="text-[13px] text-muted">{detail}</span>}
      </span>
      {soon ? (
        <span className="rounded-full bg-sun-tint px-2.5 py-0.5 text-xs font-extrabold text-sun-text">
          Soon
        </span>
      ) : (
        <ChevronIcon size={20} className="text-muted" />
      )}
    </>
  );
  return (
    <li className="border-b border-line-soft last:border-0">
      {href ? (
        <Link href={href} className="flex min-h-14 items-center gap-3 py-2.5 text-ink">
          {body}
        </Link>
      ) : (
        <div className="flex min-h-14 items-center gap-3 py-2.5">{body}</div>
      )}
    </li>
  );
}

async function StudentRow() {
  const { student } = await getStudentMode();
  return (
    <li className="border-b border-line-soft">
      <StudentSwitch on={student} />
    </li>
  );
}

// Student mode hides the payroll calculator: its data stays saved.
async function PayRow() {
  const { student } = await getStudentMode();
  if (student) return null;
  return (
    <Row
      title="Pay"
      detail="Days worked, late, overtime, SSS, PhilHealth, Pag-IBIG, tax"
      href="/payroll"
    />
  );
}

async function PaydayRow() {
  const mode = await getStudentMode();
  if (mode.student) {
    // getStudentMode waits for the request, so the clock is read at request time.
    const next = upcomingAllowance(mode, today());
    return (
      <Row
        title="Next allowance"
        detail={next ? formatShortDay(next, today()) : "Not set"}
        href="/settings/allowance"
      />
    );
  }
  const items = await getRecurringItems();
  const payday = items.find((i) => i.kind === "payday");
  const bills = items.filter((i) => i.kind === "bill");
  const pay = payday
    ? `${describeSchedule(payday)}${payday.amount ? ` · ${hasOwnAmounts(payday) ? "about " : ""}${formatPeso(payday.amount)}` : ""}`
    : "Payday not set";
  return (
    <Row
      title="Payday & bills"
      detail={`${pay} · ${bills.length} ${bills.length === 1 ? "bill" : "bills"}`}
      href="/settings/payday"
    />
  );
}

async function CategoriesRow() {
  const mine = (await getUserCategories()).filter((c) => !c.hidden);
  return (
    <Row
      title="Categories"
      detail={mine.length ? `${mine.length} of your own` : "Add your own"}
      href="/settings/categories"
    />
  );
}

async function BudgetsRow() {
  const budgets = await getBudgets();
  const total = budgets.reduce((sum, b) => sum + b.amount, 0);
  return (
    <Row
      title="Budgets"
      detail={
        budgets.length
          ? `${budgets.length} set · ${formatPeso(total)} per kinsenas`
          : "Limits per kinsenas"
      }
      href="/plan/budgets"
    />
  );
}

async function Widget() {
  const key = await getWidgetKey();
  if (key === "missing") {
    return (
      <p className="text-[15px] text-muted">
        Run step 9 in <strong className="text-ink">supabase/SQL_GUIDE.md</strong> to turn on the
        home screen widget.
      </p>
    );
  }
  return (
    <WidgetSetup keyMadeOn={key ? `on ${formatShortDay(today(new Date(key.createdAt)))}` : null} />
  );
}

async function Notifications() {
  const setup = await getPushSetup();
  if (setup === "missing") {
    return (
      <p className="text-[15px] text-muted">
        Run step 33 in <strong className="text-ink">supabase/SQL_GUIDE.md</strong>.
      </p>
    );
  }
  return (
    <NotifySetup
      phones={setup.phones}
      prefs={setup.prefs}
      publicKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null}
    />
  );
}

async function Profile() {
  const user = await getCurrentUser();
  return <DisplayNameForm initialName={user.name} />;
}

async function SignedInAs() {
  const user = await getCurrentUser();
  return (
    <p className="text-muted">
      Signed in as <strong className="text-ink">{user.email}</strong>
    </p>
  );
}

/** A few lines of text and a button, for a settings card still loading. */
function SettingsBlockSkeleton({ lines }: { lines: number }) {
  return (
    <div role="status" className="flex flex-col gap-2.5">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: lines }, (_, i) => (
        <Bone key={i} className={`h-4 ${i === lines - 1 ? "w-2/3" : "w-full"}`} />
      ))}
      <Bone className="mt-1.5 h-11 w-40 rounded-full" />
    </div>
  );
}
