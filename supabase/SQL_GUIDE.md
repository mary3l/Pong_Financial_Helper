# Database setup, step by step

Every phase of the app adds tables or columns. Each one is a file in
`supabase/migrations/`. Run them **once each, in order**, in the Supabase SQL Editor.
Pick up from the first step you haven't run yet.

## How to run one file

1. Open your project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. In the left sidebar click **SQL Editor**, then **+ New query** (or the **+** tab).
3. Open the migration file from this folder in your editor, select everything
   (`Ctrl+A`), copy it, and paste it into the query box.
4. Click **Run** (or press `Ctrl+Enter`).
5. You should see **Success. No rows returned**.
6. Paste the **Check** query for that step into a new query and run it. It should
   return what the step says.

If Supabase asks *"This query has destructive operations, run anyway?"*, that's the
`drop constraint` lines that swap a rule for a wider one. No data is deleted; click
**Run this query**.

### If something goes wrong

| Error | What it means | What to do |
| --- | --- | --- |
| `relation "..." already exists` / `column "..." already exists` | That file was already run. | Skip to the next step. |
| `relation "public.xyz" does not exist` | An earlier file wasn't run. | Run the earlier steps first, in order. |
| `constraint "..." does not exist` | The file ran halfway before. | Tell Claude which step and the full error. |
| App shows `Supabase PGRST205` | A table the screen needs is missing. | Run the step that creates it. |

After the last step, reload the app. If a screen still says a table is missing, wait a
few seconds (Supabase refreshes its API cache) and reload again.

---

## Step 1 · Phase 0: wallets and transactions

File: `migrations/0001_accounts_transactions.sql`

Adds `accounts` (your wallets), `transactions` and the `account_balances` view.

**Check**

```sql
select count(*) from information_schema.tables
where table_schema = 'public' and table_name in ('accounts', 'transactions', 'account_balances');
```

Expect `3`.

## Step 2 · Phase 1: payday and bills

File: `migrations/0002_recurring_items.sql`

Adds `recurring_items` (your payday schedule and monthly bills).

**Check**

```sql
select to_regclass('public.recurring_items') is not null as ok;
```

Expect `true`.

## Step 3 · Phase 2: planning

File: `migrations/0003_planning.sql`

Adds `bill_payments` (Pay), `planned_expenses` and `budgets`.

**Check**

```sql
select count(*) from information_schema.tables
where table_schema = 'public' and table_name in ('bill_payments', 'planned_expenses', 'budgets');
```

Expect `3`.

## Step 4 · Recurring and planned income & expenses

File: `migrations/0004_scheduled_cashflows.sql`

Powers **Plan › Scheduled**: payroll, allowance, rent, tuition, once or on repeat, with
**Add income** / **Pay** to log them in one tap.

- `recurring_items` can now be `income` too, and gets `category` and `ends_on`.
- `planned_expenses` gets `type` (`expense` or `income`), so one-off income like a 13th
  month pay can be planned too.

Supabase will warn about a destructive operation (it swaps the rule for which kinds are
allowed). Click **Run this query**. Nothing is deleted.

**Check**

```sql
select
  (select count(*) from information_schema.columns
   where table_name = 'recurring_items' and column_name in ('category', 'ends_on')) as recurring_columns,
  (select count(*) from information_schema.columns
   where table_name = 'planned_expenses' and column_name = 'type') as planned_columns;
```

Expect `recurring_columns = 2` and `planned_columns = 1`.

## Step 5 · Phase 3: BNPL, loans and digital banks

File: `migrations/0005_installments_loans.sql`

Powers SPayLater / Atome payment plans in Add, **Money › + BNPL**, **Money › + Loan**,
the credit line and loan screens, and installments in Coming up and the forecast.

- `installment_plans`: one row per BNPL purchase or loan.
- `scheduled_payments`: one row per installment, linked to the transfer (and fee
  expense) once you pay it.

MariBank, GoTyme, GCash and Maya need nothing new: add them as normal wallets.

**Check**

```sql
select count(*) from information_schema.tables
where table_schema = 'public' and table_name in ('installment_plans', 'scheduled_payments');
```

Expect `2`.

## Step 6 · Phase 4: utang, pautang and split bills

File: `migrations/0006_people.sql`

Powers **Money › Utang & pautang**, Lend / borrow, the person screen (Record payment,
Send reminder, Forgive), the **Split this bill** toggle in Add, and the overdue nudge
on Home.

- `accounts` can now be of type `person`: each person's balance is what they owe you
  (above 0) or what you owe them (below 0). Adds an optional `contact` column.
- `person_entries`: due date, kind (lend, borrow, split, payment, forgive) and the
  "count it in my forecast" switch for each utang / pautang transaction.

Supabase will warn about a destructive operation (it swaps the rule for which account
types are allowed). Click **Run this query**. Nothing is deleted.

**Check**

```sql
select
  to_regclass('public.person_entries') is not null as entries_table,
  exists (select 1 from information_schema.columns
          where table_name = 'accounts' and column_name = 'contact') as contact_column;
```

Expect `true` and `true`.

## Step 7 · Phase 5: Grocery mode

File: `migrations/0007_grocery.sql`

Powers **Grocery mode** checkout and price memory.

- `products` and `product_prices`: each barcode you've scanned, and what it cost at
  each store, so next time it fills in by itself.
- `grocery_trips` and `grocery_items`: a finished trip and its items, attached to the one
  Groceries expense it saves. Deleting that expense in Activity deletes the trip too.

The trip you're on is kept on your phone until checkout, so nothing is saved here while
you shop.

**Check**

```sql
select count(*) from information_schema.tables
where table_schema = 'public'
  and table_name in ('products', 'product_prices', 'grocery_trips', 'grocery_items');
```

Expect `4`.

## Step 8 · Phase 6: security hardening

File: `migrations/0008_hardening.sql`

No new screens. It tightens per-user data security:

- Signed-out visitors (Supabase's `anon` role) lose all access to the app's tables and
  the balances view. Row-level security already hid everything from them; now the
  grants are gone too, including for tables you add later.
- The balances view is re-confirmed to run with your own rights, so RLS applies.
- Notes and categories have length limits, a credit limit only fits a credit line, and
  only lending, borrowing and splits can carry a due date. These apply to new and edited
  rows; rows you already have are left as they are.

**Check**

```sql
-- Tables in public without row-level security. Expect no rows.
select c.relname as table_without_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

-- Anything signed-out visitors can still touch. Expect no rows.
select table_name, privilege_type
from information_schema.role_table_grants
where grantee = 'anon' and table_schema = 'public';
```

Run them one at a time: both should say **Success. No rows returned**.

## Step 9 · Home screen widget

File: `migrations/0009_widget.sql`

Adds `widget_keys` and the `widget_spent_today` function for the iPhone widget
(Settings › Home screen widget). Only a hash of each widget key is stored, and the key can
read one thing: what you spent today.

**Check**

```sql
select to_regclass('public.widget_keys') is not null
   and to_regprocedure('public.widget_spent_today(text)') is not null as ok;
```

Expect `true`.

## Step 10 · Wallet categories and daily interest

File: `migrations/0010_wallet_categories_interest.sql`

Powers the **Category** (Spending, Savings, Emergency fund, Investments) and **Interest rate**
fields when you edit a wallet in Money, and **+ Add interest** for MariBank and GoTyme.

- `accounts.purpose`: what the wallet's money is for. Every wallet you have starts as
  Spending, so Safe to spend doesn't change until you pick another category.
- `accounts.interest_rate` and `interest_since`: the yearly rate and the day it was set.

Until you run this, the app still works and treats every wallet as Spending; saving a
category or rate asks you to run this step.

**Check**

```sql
select count(*) from information_schema.columns
where table_name = 'accounts' and column_name in ('purpose', 'interest_rate', 'interest_since');
```

Expect `3`.

## Step 11 · GoTyme monthly interest

File: `migrations/0011_interest_payout.sql`

Lets a wallet say **when** the bank credits its interest. MariBank adds it every day;
GoTyme Go Save works it out daily but adds the month's interest on the 1st, after the
20% tax.

- `accounts.interest_payout`: `daily` or `monthly`. Every wallet you have starts as
  `daily`, so nothing changes until you set a wallet to monthly.

Until you run this, the app still works and treats every wallet's interest as daily;
setting a wallet to monthly asks you to run this step.

**Check**

```sql
select count(*) from information_schema.columns
where table_name = 'accounts' and column_name = 'interest_payout';
```

Expect `1`.

## Step 12 · Split bills as one row in Activity

File: `migrations/0012_split_groups.sql`

Ties together every record a split bill makes (your share and each person's pautang),
so Activity shows the bill as **one row** and tapping it opens the breakdown.

- `transactions.split_id`: the same id on every record of one split.
- Splits you already saved are linked too (their transfers and "my share" expense,
  matched by wallet, day and bill total).

Until you run this, the app still works and shows each record of a split on its own
row.

**Check**

```sql
select count(*) from information_schema.columns
where table_name = 'transactions' and column_name = 'split_id';
```

Expect `1`.

## Step 13 · Payroll calculator

File: `migrations/0013_payroll.sql`

Lets Plan › Scheduled › **Payroll calculator** work out each payday from your daily
rate, the days you worked, late minutes and overtime, and keep your SSS, PhilHealth,
Pag-IBIG and 8% income tax in Money going out.

- `payroll_settings`: your daily rate, hours per day, start time, overtime rate and
  which contributions you pay.
- `payroll_days`: each day of a saved cutoff (worked, leave with its reason, or off,
  and your time in).
- `payroll_overtime`: overtime entries, by time.
- `recurring_items.payroll_key` and `planned_expenses.payroll_key`: mark the bills the
  calculator manages.

Until you run this, the app still works; the Payroll calculator screen asks you to run
this step.

**Check**

```sql
select count(*) from information_schema.tables
where table_schema = 'public' and table_name in ('payroll_settings', 'payroll_days', 'payroll_overtime');
```

Expect `3`.

## Step 14 · Time on transactions

File: `migrations/0014_transaction_time.sql`

Lets Add and Edit save the **time** something happened, next to its date, and
Activity shows it ("Nov 5, 3:42 PM").

- `transactions.occurred_time`: the time you picked, in Philippine time. Empty for
  older records; those show the time they were logged.

Until you run this, the app still works: it saves without the time you picked and
shows when each record was logged.

**Check**

```sql
select count(*) from information_schema.columns
where table_name = 'transactions' and column_name = 'occurred_time';
```

Expect `1`.

## Step 15 · Subcategories

File: `migrations/0015_subcategories.sql`

Lets you type your own **subcategory** under a category in Add and Edit, like
Transpo › Jeep or Food › Merienda. The ones you've used before show up as chips next
time, most used first.

- `transactions.subcategory`: what you typed, up to 40 characters. Empty for older
  records and transfers.

Until you run this, the app still works without subcategories; saving one asks you to
run this step.

**Check**

```sql
select count(*) from information_schema.columns
where table_name = 'transactions' and column_name = 'subcategory';
```

Expect `1`.

## Step 16 · Savings goals (GoTyme GoalSave)

File: `migrations/0016_wallet_goals.sql`

Gives a Savings, Emergency fund or Investments wallet a **goal**: how much you're saving
for and, if you like, by when. It works like a GoTyme GoalSave, so add each GoalSave as
its own wallet. With a date, Money shows what to put in every day, week or month to get
there, counting the wallet's interest (GoTyme works it out daily and adds it on the 1st,
after the 20% tax).

- `accounts.goal_amount`: the target in pesos. Empty means no goal.
- `accounts.goal_date`: the deadline. Optional, and only with a goal amount.

Until you run this, wallets work as before; saving a goal asks you to run this step.

**Check**

```sql
select count(*) from information_schema.columns
where table_name = 'accounts' and column_name in ('goal_amount', 'goal_date');
```

Expect `2`.

## Step 17 · Dollar wallets and time deposits (GoTyme USD Time Deposit)

File: `migrations/0017_usd_time_deposits.sql`

Lets a wallet hold **US dollars**, and lets a wallet be a **time deposit** that pays its
interest when it matures. Name a wallet "GoTyme USD" and Money offers to set it up.

- `accounts.currency`: `PHP` (every wallet you have now) or `USD`. A wallet's balance and
  its transactions are in its own currency. It's picked when you add the wallet.
- `accounts.fx_rate`: pesos per US$1, which you set. Dollars count in You have and Net
  worth at this rate. They're never spending money, so never in Safe to spend.
- `accounts.matures_on`: when a time deposit matures. Interest builds up daily and is
  added that day, after a 15% tax on dollars (20% on pesos).
- `accounts.interest_payout` can now also be `maturity`.
- `transactions.to_amount`: on a transfer between a peso and a dollar wallet, what
  landed (₱5,850 out, $100 in).
- A check on every transaction makes sure a transfer between pesos and dollars says
  what landed, and that nothing is bought with dollars (they only move by transfer).
- `account_balances` is replaced so a transfer adds what landed.

Until you run this, every wallet is in pesos; adding a dollar wallet or a time deposit
asks you to run this step.

**Check**

```sql
select count(*) from information_schema.columns
where (table_name = 'accounts' and column_name in ('currency', 'fx_rate', 'matures_on'))
   or (table_name = 'transactions' and column_name = 'to_amount');
```

Expect `4`.

## Step 18 · Your own contribution amounts

File: `migrations/0018_contribution_amounts.sql`

Lets the Payroll calculator use the SSS, PhilHealth and Pag-IBIG amounts your company
actually takes (say, while you're not yet regular) instead of the standard rates.

- `payroll_settings.sss_amount`, `philhealth_amount`, `pagibig_amount`: what you
  entered. Empty means calculated.

Until you run this, the calculator uses the standard rates; saving your own amounts
asks you to run this step.

**Check**

```sql
select count(*) from information_schema.columns
where table_name = 'payroll_settings' and column_name in ('sss_amount', 'philhealth_amount', 'pagibig_amount');
```

Expect `3`.

## Step 19 · Statement cutoff, and someone else using your credit line

File: `migrations/0019_cutoff_and_borrowed_lines.sql`

Powers **Statement cuts off** when you add or edit a credit line, and lending from a
credit line (Tita Flora used your Atome and pays it herself).

- `accounts.cutoff_day`: the day the credit line's statement closes. A purchase on or
  before it goes on the next bill; one after it waits a month. Empty: Pong guesses, as
  before.
- `installment_plans.person_id`: the person who pays a plan on your credit line. Their
  installments stay on the credit line's bills, but never count in your forecast, Safe
  to spend or BNPL cap, and **They paid** sends their payment straight to the bill.

Until you run this, credit lines work as before; saving a cutoff day or lending from a
credit line asks you to run this step.

**Check**

```sql
select count(*) from information_schema.columns
where (table_name = 'accounts' and column_name = 'cutoff_day')
   or (table_name = 'installment_plans' and column_name = 'person_id');
```

Expect `2`.

---

## Step 20 · Safe to spend on the home screen widget

File: `migrations/0020_widget_safe_to_spend.sql`

Makes the iPhone widget show what's left of today's Safe to spend instead of Spent today.

- `widget_keys.sts_on`, `sts_per_day`, `sts_next_payday`: each time Home works out Safe to
  spend, it saves the day's amount here (only if you made a widget key).
- `widget_safe_to_spend(widget_key)`: the widget takes today's spending off that amount, with
  the same rule as Home (Spending wallets only; bills and installments you marked paid don't
  count).

Until you run this, the widget keeps showing Spent today. After running it, open Home once so
it saves today's amount, and copy the widget script again from Settings › Home screen widget.

**Check**

```sql
select to_regprocedure('public.widget_safe_to_spend(text)') is not null;
```

Expect `true`.

---

## Step 21 · Your cutoff days, and pay that changes from a cutoff

File: `migrations/0021_payroll_pay_changes.sql`

Lets the payroll calculator use your company's cutoffs (like 3–17 and 18–2) and change your
daily rate, hours, start time or overtime rate from one cutoff on (a raise, say), without
changing the cutoffs before it.

- `payroll_settings.cutoff_day1`, `cutoff_day2`: the days your two cutoffs start. Blank: the
  1st and 16th.
- `payroll_pay_changes`: one row per change, starting on a cutoff's first day. Cutoffs before
  the first change use the rate in `payroll_settings`.

Until you run this, cutoffs are 1–15 and 16–end, and editing your pay changes it for every
cutoff, like before.

**Check**

```sql
select to_regclass('public.payroll_pay_changes') is not null;
```

Expect `true`.

## Step 22 · Paydays that differ, and cutoffs that follow your payday

File: `migrations/0022_payday_amounts.sql`

Lets weekly pay skip weeks (only the 1st and 3rd Friday, say) and gives each payday its own
amount (week 1, week 2, ... or the 15th and the 30th). The payroll calculator's cutoffs follow
your payday: a week for weekly pay, a month for monthly pay.

- `recurring_items.pay_weeks`: the weeks of the month a weekly payday falls on. Blank: every week.
- `recurring_items.pay_amounts`: each payday's own amount. Blank: the same every payday.
- `payroll_settings.cutoff_weekday`, `cutoff_month_day`: the day your cutoff week or month starts.
  Blank: Monday, and the 1st.

Until you run this, every payday is the same amount and weekly cutoffs start on Monday.

**Check**

```sql
select count(*) from information_schema.columns
where (table_name = 'recurring_items' and column_name in ('pay_weeks', 'pay_amounts'))
   or (table_name = 'payroll_settings' and column_name in ('cutoff_weekday', 'cutoff_month_day'));
```

Expect `4`.

## Step 23 · Pay every work day, a monthly rate, weekends, and moved cutoffs

File: `migrations/0023_daily_pay.sql`

The payroll calculator's **Your pay** screen sets how you're paid, and these let it cover
more kinds of pay:

- A payday can be **every work day** (`recurring_items.frequency = 'daily'`), handed over on
  the weekdays in `pay_weekdays`.
- `payroll_settings.monthly_pay`: a rate **per month** instead of per day. Each payday's base is
  its share (half, twice a month), and a work day you miss takes off monthly pay ÷ 22.
- `payroll_settings.saturday`, `sunday`: `off`, `regular` (a work day) or `overtime` (only the
  hours you work, at your overtime rate).
- `payroll_cutoff_changes`: one cutoff on other dates than usual (it ended a day early), and the
  day it's paid if that moved. The cutoffs either side move to meet it.

Until you run this, pay is per day, weekends are off, and cutoffs keep their usual dates.

If Supabase asks about destructive operations, that's the old frequency checks being swapped
for ones that allow `daily`. No data is deleted.

**Check**

```sql
select to_regclass('public.payroll_cutoff_changes') is not null;
```

Expect `true`.

## Step 24 · Contributions your office takes from your pay

File: `migrations/0024_payroll_deductions.sql`

Adds `payroll_deductions`: contributions like **GSIS** that your office takes from your
salary. In the payroll calculator, **Contributions › Taken from your pay › +** adds one with its
monthly amount. It comes off the month's last payday, so that payday shows gross pay minus your
contributions, and the payday dialog shows the breakdown. They're not bills: Money going out and
Pay ahead don't list them.

Until you run this, the + list stays empty.

**Check**

```sql
select to_regclass('public.payroll_deductions') is not null;
```

Expect `true`.

## Step 25 · How you earn, estimated contributions, and salary loans

File: `migrations/0025_employment_and_salary_loans.sql`

Run it after step 24: it changes `payroll_deductions`.

- `payroll_settings.employment`: **How you earn** in the payroll calculator. `government` or
  `private` employees have GSIS or SSS, PhilHealth, Pag-IBIG and tax taken from their pay;
  `self` (self-employed, the default) pay theirs themselves, as before; `none` is daily-paid
  with no contributions.
- `payroll_deductions.kind`: which contribution it is (`gsis`, `sss`, `philhealth`, `pagibig`,
  `tax` or `other`). `amount` can now be empty: Pong estimates it from your pay until you type
  the one on your payslip.
- `payroll_deductions.taken`: the whole monthly amount off the month's last payday (`last`),
  or split evenly over each payday of the month (`each`).
- `installment_plans.pay_by`: `salary` for a loan your office takes from your pay (GSIS MPL, a
  Pag-IBIG or SSS salary loan), chosen with **Taken from my salary** when you add the loan. Its
  payments come off your payday instead of a wallet, so they're not a bill in the forecast.

Until you run this, every contribution is a monthly amount you type and every loan is paid
from a wallet.

**Check**

```sql
select exists (select 1 from information_schema.columns
               where table_name = 'installment_plans' and column_name = 'pay_by');
```

Expect `true`.

---

## Step 26 · Credit cards

File: `migrations/0026_credit_cards.sql`

- `accounts.credit_kind`: `card` for a bank credit card (BPI, BDO, Metrobank…), `bnpl` (the
  default) for SPayLater, Atome and the like. Picked with **Credit card / BNPL** when you add a
  credit line. A card's purchases go on the statement in full ("Straight") unless you pick
  installments; it has no BNPL cap and can be paid early.

Until you run this, every credit line is BNPL.

**Check**

```sql
select exists (select 1 from information_schema.columns
               where table_name = 'accounts' and column_name = 'credit_kind');
```

Expect `true`.

---

## Step 27 · Your own categories

File: `migrations/0027_user_categories.sql`

- `user_categories`: categories you add in **Settings › Categories**, for expenses or income,
  each with a name, an icon and a colour. Entries keep its key (`u_milk_tea`), like the built-in
  ones, so renaming it renames it everywhere. Hidden ones aren't offered for new entries.
- Only you can see or change yours (row-level security, like every other table).

Until you run this, only the built-in categories are there.

**Check**

```sql
select to_regclass('public.user_categories') is not null;
```

Expect `true`.

---

## Step 28 · Spending goals

File: `migrations/0028_spending_goals.sql`

- `spending_goals`: goals you set in **Insights**, like "Spend under ₱1,500 on Transpo › Grab by
  Nov 30". Each has a category, an optional subcategory, an amount and a start and end date (up to
  a year). What counts toward it comes from your transactions.
- Only you can see or change yours (row-level security, like every other table).

Until you run this, Insights shows your trends and suggestions but can't save goals.

**Check**

```sql
select to_regclass('public.spending_goals') is not null;
```

Expect `true`.

---

## Step 29 · Your wishlist

File: `migrations/0029_wishlist.sql`

- `wishlist_items`: plans in **Plan › Wishlist**, like a trip or a new phone, with the window to
  look in (from a date, and by a date if you set one) and the fee if it goes on a card or BNPL.
  Pong picks the gentlest date and way to pay for each one on its own. None of it is in your
  forecast until you tap **Make it real**, which adds Pong's pick to Plan › Scheduled.
- Only you can see or change yours (row-level security, like every other table).

Until you run this, Plan › Wishlist asks you to run this step first.

**Check**

```sql
select to_regclass('public.wishlist_items') is not null;
```

Expect `true`.

---

## Step 30 · Plans and their scheduled payments

File: `migrations/0030_plan_links.sql`

- `planned_expenses.wish_id`: which wishlist plan a scheduled payment came from. Plan › Scheduled
  shows a plan's payments as one row, and removing or changing a plan you made real takes its
  unpaid payments with it.
- Plans you already made real are linked by name when you run it.

Until you run this, plans you make real still work, but they show as separate payments.

**Check**

```sql
select exists (select 1 from information_schema.columns
               where table_name = 'planned_expenses' and column_name = 'wish_id');
```

Expect `true`.

Then, in [Check access and connections](#check-access-and-connections):

- The CRUD check shows `planned_expenses` and `wishlist_items` with every column `true`.
- The connections check lists `planned_expenses_wish_fkey`:
  `planned_expenses (wish_id, user_id) → wishlist_items (id, user_id)`, on delete `set null (wish_id)`.

---

## Step 31 · Saving up for a plan

File: `migrations/0031_set_asides.sql`

- `planned_expenses.type` can be `set_aside`: money you move from a spending wallet into savings
  on a payday, for a wishlist plan with a "save from" and a "ready by" date.
- `planned_expenses.to_account_id`: the savings wallet it goes into. Mark done logs a transfer
  into it, never spending.

Until you run this, the wishlist still shows how much to save each payday, but Make it real on a
save-up plan says to run this step first.

**Check**

```sql
select exists (select 1 from information_schema.columns
               where table_name = 'planned_expenses' and column_name = 'to_account_id');
```

Expect `true`.

Then, in [Check access and connections](#check-access-and-connections):

- The CRUD check shows `planned_expenses` with every column `true`.
- The connections check lists `planned_expenses_to_account_fkey`:
  `planned_expenses (to_account_id, user_id) → accounts (id, user_id)`, on delete
  `set null (to_account_id)`.

---

## Step 32 · Save every payday

File: `migrations/0032_payday_savings.sql`

- `recurring_items.kind` can be `saving`: a set amount you move into a savings wallet on every
  payday ("pay yourself first"). It falls on your payday's dates, and Safe to spend holds it back
  from the day your pay lands.
- `recurring_items.to_account_id`: the savings wallet it goes into. Set aside logs a transfer into
  it, never spending. One payday saving per wallet.

Until you run this, Money › Savings says to run this step before you can save every payday.
Everything else works as before.

**Check**

```sql
select exists (select 1 from information_schema.columns
               where table_name = 'recurring_items' and column_name = 'to_account_id');
```

Expect `true`.

Then, in [Check access and connections](#check-access-and-connections):

- The CRUD check shows `recurring_items` with every column `true`.
- The connections check lists `recurring_items_to_account_fkey`:
  `recurring_items (to_account_id, user_id) → accounts (id, user_id)`, on delete `cascade`.

---

## Step 33 · Phone notifications

File: `migrations/0033_push_notifications.sql`

- `push_subscriptions`: each phone or browser that turned notifications on in Settings ›
  Notifications (its push address and encryption keys).
- `notify_settings`: which kinds you want: bills & payments, payday, utang/pautang.
- `push_reminders`: what to send on which day. Pong rewrites the unsent ones each time Home, Plan
  or Payments loads, so paying or removing something takes its reminder away.
- `push_claim_due` and `push_drop_subscription`: the two functions the daily job calls (8:00 AM
  Manila). Like the widget's, they run with the owner's rights, and they only work with the job's
  secret. A wrong secret gets nothing.
- `private.push_cron_secret`: only the SHA-256 hash of that secret, in a schema the app's API
  never shows.

Until you run this, Settings › Notifications says to run this step. Everything else works as
before.

**Then save the daily job's secret** (once, and again whenever you change `CRON_SECRET`). Use the
same value you put in Vercel as `CRON_SECRET`. Only its hash is stored:

```sql
insert into private.push_cron_secret (hash)
values (encode(sha256(convert_to('PASTE-YOUR-CRON_SECRET-HERE', 'UTF8')), 'hex'))
on conflict (id) do update set hash = excluded.hash;
```

**And in Vercel** (Settings › Environment Variables), add the following, then redeploy:

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | from `node scripts/make-vapid-keys.mjs` |
| `VAPID_PRIVATE_KEY` | from the same run. Keep it secret |
| `CRON_SECRET` | any long random string, e.g. from `openssl rand -base64 32` |

`vercel.json` runs the job every day at 00:00 UTC (8:00 AM in Manila).

**Check**

```sql
select to_regclass('public.push_reminders') is not null       as tables,
       exists (select 1 from private.push_cron_secret)        as secret_saved;
```

Expect `true`, `true`.

Then, in [Check access and connections](#check-access-and-connections):

- The CRUD check shows `push_subscriptions`, `notify_settings` and `push_reminders` with every
  column `true` and four policies each.
- The connections check lists each one's `user_id → auth.users (id)`, on delete `cascade`.
  Reminders don't link to bills: they can come from six different tables, and Pong rewrites them
  from the forecast instead.

---

## Step 34 · Grocery list

File: `migrations/0034_grocery_list.sql`

- `grocery_list_items`: the things you plan to buy, written at home in Grocery › List. Each has a
  name, a quantity, your own price guess (or none, so Pong uses the price it remembers from your
  scans), Must-have or Nice-to-have, and whether it's ticked off.
- `product_id`: the scanned product it is, when it is one. If that product is deleted, the item
  stays by name and only this link is cleared.

Until you run this, Grocery › List says to run this step. Shop mode (scan as you shop) works as
before.

**Check**

```sql
select to_regclass('public.grocery_list_items') is not null;
```

Expect `true`.

Then, in [Check access and connections](#check-access-and-connections):

- The CRUD check shows `grocery_list_items` with every column `true` and one policy.
- The connections check lists `grocery_list_items_user_id_fkey` (`user_id → auth.users (id)`, on
  delete `cascade`) and `grocery_list_items_product_id_user_id_fkey`:
  `grocery_list_items (product_id, user_id) → products (id, user_id)`, on delete `set null`.

---

## Step 35 · Pay for every kind of job

File: `migrations/0035_pay_rules.sql`

- `payroll_settings.allowance`: PERA or another allowance, a month's worth. It comes with the
  month's first payday.
- `payroll_settings.varies`: your pay changes each time, so you type what came in.
- `payroll_days.paid`: a leave that still gets the day's pay. Leave you saved before stays unpaid.
- `payroll_months`: paid by the week from a monthly salary, a month's weekly amounts when you
  type them from your payslip (Estimated Pay › Edit).

Until you run this, Pay works out every payday as usual, without PERA. Paid leave, changing a
month's weekly amounts, and switching to pay that changes each time say to run this step.

**Check**

```sql
select to_regclass('public.payroll_months') is not null as months,
       exists (select 1 from information_schema.columns
               where table_name = 'payroll_settings' and column_name = 'allowance') as allowance,
       exists (select 1 from information_schema.columns
               where table_name = 'payroll_days' and column_name = 'paid') as paid_leave;
```

Expect `true`, `true`, `true`.

Then, in [Check access and connections](#check-access-and-connections):

- The CRUD check shows `payroll_months` with every column `true` and one policy.
- The connections check lists `payroll_months_user_id_fkey` (`user_id → auth.users (id)`, on
  delete `cascade`).

---

## Step 36 · Skip a payday saving

File: `migrations/0036_saving_skips.sql`

- `saving_skips`: a payday you left out of a payday saving, from Fix it (Home, when bills ahead
  need more than you have). Only that payday is skipped; the others still save. Money › Savings
  shows it with Undo.
- `recurring_item_id`: the payday saving it skips. Removing that saving removes its skips.

Until you run this, Fix it doesn't offer to skip a payday saving. Moving a planned purchase and
asking for pautang work without it.

**Check**

```sql
select to_regclass('public.saving_skips') is not null;
```

Expect `true`.

Then, in [Check access and connections](#check-access-and-connections):

- The CRUD check shows `saving_skips` with every column `true` and one policy.
- The connections check lists `saving_skips_user_id_fkey` (`user_id → auth.users (id)`, on delete
  `cascade`) and `saving_skips_recurring_item_id_user_id_fkey`:
  `saving_skips (recurring_item_id, user_id) → recurring_items (id, user_id)`, on delete `cascade`.

---

## Check access and connections

Two read-only checks you can run any time. They only look; they change nothing.

### What the app can do with each table (CRUD)

CRUD is the four things the app does with your data: **C**reate (add a row), **R**ead (see
it), **U**pdate (change it) and **D**elete (remove it). Two things decide each one:

- **Grants**: whether signed-in users (the `authenticated` role) may do it on the table at all.
- **Row-level security (RLS)** and its **policies**: the rules that narrow it to _your own_ rows.

```sql
select
  c.relname                                                   as table_name,
  c.relrowsecurity                                            as rls_on,
  has_table_privilege('authenticated', c.oid, 'INSERT')       as can_create,
  has_table_privilege('authenticated', c.oid, 'SELECT')       as can_read,
  has_table_privilege('authenticated', c.oid, 'UPDATE')       as can_update,
  has_table_privilege('authenticated', c.oid, 'DELETE')       as can_delete,
  not has_table_privilege('anon', c.oid, 'SELECT')            as visitors_blocked,
  coalesce((select string_agg(p.policyname || ' (' || p.cmd || ')', ', ' order by p.policyname)
            from pg_policies p
            where p.schemaname = 'public' and p.tablename = c.relname), 'none') as policies
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by c.relname;
```

**How to read it**

- Every table should show `true` in every column, and at least one policy. Each table here is
  meant to be fully yours to add to, see, change and remove.
- `rls_on = false` or `policies = none`: that table isn't protected to your own rows. Re-run the
  migration that made it.
- `visitors_blocked = false`: signed-out visitors were given access. Re-run step 8.
- A policy with `(ALL)` covers all four of Create, Read, Update and Delete. Some tables, like
  `widget_keys`, have one policy for each instead (`SELECT`, `INSERT`, `UPDATE`, `DELETE`).

### What each table connects to

A connection (a _foreign key_) is a column that points to a row in another table, like a
scheduled payment pointing to the plan it came from. Each one also says what happens to this
row when the row it points to is deleted:

- **cascade**: this row is deleted too.
- **set null**: this row stays, and just the link is cleared.
- **restrict / no action**: the other row can't be deleted while this one points to it.

```sql
select
  c.conrelid::regclass                                        as table_name,
  c.conname                                                   as connection,
  '(' || (select string_agg(a.attname, ', ' order by k.ord)
          from unnest(c.conkey) with ordinality k(attnum, ord)
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum)
      || ') → ' || c.confrelid::regclass || ' ('
      || (select string_agg(a.attname, ', ' order by k.ord)
          from unnest(c.confkey) with ordinality k(attnum, ord)
          join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum)
      || ')'                                                  as points_to,
  case c.confdeltype
    when 'c' then 'cascade'
    when 'n' then 'set null'
    when 'd' then 'set default'
    when 'r' then 'restrict'
    else 'no action'
  end || coalesce(' (' || (select string_agg(a.attname, ', ')
                           from unnest(c.confdelsetcols) s(attnum)
                           join pg_attribute a on a.attrelid = c.conrelid
                                              and a.attnum = s.attnum) || ')', '')
                                                              as on_delete
from pg_constraint c
join pg_namespace n on n.oid = c.connamespace
where c.contype = 'f' and n.nspname = 'public'
order by 1, 2;
```

**How to read it**, with examples from this app:

- `user_id → auth.users (id)`, **cascade**: deleting your account deletes all your rows.
- `(account_id, user_id) → accounts (id, user_id)`: links carry `user_id` too, so a row can only
  ever point to one of _your_ rows, never someone else's.
- `planned_expenses (wish_id, user_id) → wishlist_items (id, user_id)`, **set null (wish_id)**:
  removing a plan keeps its payments that were already paid (as history) and only clears the
  link. Pong deletes the unpaid ones itself first.
- `planned_expenses (to_account_id, user_id) → accounts (id, user_id)`, **set null
  (to_account_id)**: deleting a savings wallet keeps its set-asides and only clears where they go.
- `(transaction_id, user_id) → transactions`, **set null (transaction_id)**: deleting a logged
  transaction makes that payment unpaid again instead of deleting it.

---

## All done?

This one query shows which steps have been run. Every column should be `true`.

```sql
select
  to_regclass('public.accounts') is not null                as step_1,
  to_regclass('public.recurring_items') is not null         as step_2,
  to_regclass('public.budgets') is not null                 as step_3,
  exists (select 1 from information_schema.columns
          where table_name = 'planned_expenses' and column_name = 'type') as step_4,
  to_regclass('public.scheduled_payments') is not null      as step_5,
  to_regclass('public.person_entries') is not null          as step_6,
  to_regclass('public.grocery_items') is not null           as step_7,
  exists (select 1 from pg_constraint
          where conname = 'accounts_credit_limit_type_check') as step_8,
  to_regclass('public.widget_keys') is not null             as step_9,
  exists (select 1 from information_schema.columns
          where table_name = 'accounts' and column_name = 'purpose') as step_10,
  exists (select 1 from information_schema.columns
          where table_name = 'accounts' and column_name = 'interest_payout') as step_11,
  exists (select 1 from information_schema.columns
          where table_name = 'transactions' and column_name = 'split_id') as step_12,
  to_regclass('public.payroll_settings') is not null        as step_13,
  exists (select 1 from information_schema.columns
          where table_name = 'transactions' and column_name = 'occurred_time') as step_14,
  exists (select 1 from information_schema.columns
          where table_name = 'transactions' and column_name = 'subcategory') as step_15,
  exists (select 1 from information_schema.columns
          where table_name = 'accounts' and column_name = 'goal_amount') as step_16,
  exists (select 1 from information_schema.columns
          where table_name = 'transactions' and column_name = 'to_amount') as step_17,
  exists (select 1 from information_schema.columns
          where table_name = 'payroll_settings' and column_name = 'sss_amount') as step_18,
  exists (select 1 from information_schema.columns
          where table_name = 'installment_plans' and column_name = 'person_id') as step_19,
  to_regprocedure('public.widget_safe_to_spend(text)') is not null as step_20,
  to_regclass('public.payroll_pay_changes') is not null     as step_21,
  exists (select 1 from information_schema.columns
          where table_name = 'recurring_items' and column_name = 'pay_amounts') as step_22,
  to_regclass('public.payroll_cutoff_changes') is not null  as step_23,
  to_regclass('public.payroll_deductions') is not null      as step_24,
  exists (select 1 from information_schema.columns
          where table_name = 'installment_plans' and column_name = 'pay_by') as step_25,
  exists (select 1 from information_schema.columns
          where table_name = 'accounts' and column_name = 'credit_kind') as step_26,
  to_regclass('public.user_categories') is not null       as step_27,
  to_regclass('public.spending_goals') is not null        as step_28,
  to_regclass('public.wishlist_items') is not null        as step_29,
  exists (select 1 from information_schema.columns
          where table_name = 'planned_expenses' and column_name = 'wish_id') as step_30,
  exists (select 1 from information_schema.columns
          where table_name = 'planned_expenses' and column_name = 'to_account_id') as step_31,
  exists (select 1 from information_schema.columns
          where table_name = 'recurring_items' and column_name = 'to_account_id') as step_32,
  to_regclass('public.push_reminders') is not null        as step_33,
  to_regclass('public.grocery_list_items') is not null    as step_34,
  to_regclass('public.payroll_months') is not null        as step_35,
  to_regclass('public.saving_skips') is not null          as step_36;
```

The first `false` is the step to run next.
