-- Pay for every kind of job: PERA, pay that changes each time, paid leave,
-- and months you checked against your payslip. Run once in Supabase after
-- 0034.
--
-- 1. payroll_settings.allowance: PERA or another allowance, a month's worth.
--    It comes with the month's first payday, and contributions and tax don't
--    count it. 0: none.
--
-- 2. payroll_settings.varies: your pay changes each time (freelance, sales),
--    so there's nothing to work out: you type what came in.
--
-- 3. payroll_days.paid: a leave that still gets the day's pay. Leave you
--    saved before this stays unpaid, as it was.
--
-- 4. payroll_months: paid by the week from a monthly salary, Pong divides it
--    by the month's 4 or 5 paydays, then asks if anything is different. A row
--    is your answer for that month. amounts null: Pong's are right.
--    Otherwise what each payday brings after deductions, in order (0: none).

alter table public.payroll_settings
  add column allowance numeric(14, 2) not null default 0
    check (allowance >= 0 and allowance <= 99999999.99),
  add column varies boolean not null default false;

alter table public.payroll_days
  add column paid boolean not null default false,
  add constraint payroll_days_paid_check check (status = 'leave' or not paid);

create table public.payroll_months (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The first of the month.
  month       date not null check (extract(day from month) = 1),
  amounts     numeric(14, 2)[] check (
    amounts is null
    or (
      cardinality(amounts) between 1 and 5
      and array_position(amounts, null) is null
      and not (0 > any (amounts))
    )
  ),
  updated_at  timestamptz not null default now(),

  primary key (user_id, month)
);

alter table public.payroll_months enable row level security;

create policy "own payroll months" on public.payroll_months
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.payroll_months to authenticated;
revoke all on public.payroll_months from anon;
