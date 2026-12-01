-- Phone notifications (Web Push). Run once in Supabase after 0032:
-- SQL Editor > New query > paste > Run. Then follow Step 33 in SQL_GUIDE.md
-- to save the daily job's secret.
--
-- push_subscriptions  each phone or browser that turned notifications on
-- notify_settings     which kinds you want (bills, payday, utang/pautang)
-- push_reminders      what to send on which day. Pong rewrites the unsent
--                     ones each time Home, Plan or Payments loads, from the
--                     same forecast those screens show.
--
-- Once a day (Vercel Cron, 8:00 AM Manila) the app calls push_claim_due with
-- the job's secret. It hands back today's reminders with the phones to send
-- them to and marks them sent. Like the widget functions, these two run with
-- the owner's rights (security definer) so the job needs no service-role key;
-- the secret is the only way in, and only its SHA-256 hash is stored.

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Where the phone's push service takes messages for it (Google, Apple, Mozilla, Microsoft).
  endpoint   text not null check (endpoint like 'https://%' and length(endpoint) <= 1000),
  -- The phone's encryption keys (base64url): messages are encrypted for it alone.
  p256dh     text not null check (length(p256dh) between 80 and 100),
  auth       text not null check (length(auth) between 16 and 32),
  label      text check (label is null or length(label) <= 40),
  created_at timestamptz not null default now(),
  unique (user_id, endpoint)
);

create table public.notify_settings (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  bills      boolean not null default true,
  payday     boolean not null default true,
  people     boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.push_reminders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  send_on    date not null,
  kind       text not null check (kind in ('bill', 'payday', 'people', 'nudge')),
  -- What it's about and for which day, e.g. bill|<id>|2026-12-05|before: one send each.
  source     text not null check (length(source) between 1 and 200),
  title      text not null check (length(title) between 1 and 80),
  body       text not null check (length(body) <= 120),
  -- The screen it opens: a path inside Pong only.
  url        text not null check (url like '/%' and url not like '//%' and length(url) <= 200),
  sent_at    timestamptz,
  unique (user_id, source)
);

create index push_reminders_due_idx on public.push_reminders (send_on) where sent_at is null;

alter table public.push_subscriptions enable row level security;
alter table public.notify_settings enable row level security;
alter table public.push_reminders enable row level security;

create policy "own push subscriptions: select" on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own push subscriptions: insert" on public.push_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own push subscriptions: update" on public.push_subscriptions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own push subscriptions: delete" on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "own notify settings: select" on public.notify_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own notify settings: insert" on public.notify_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own notify settings: update" on public.notify_settings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own notify settings: delete" on public.notify_settings
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "own push reminders: select" on public.push_reminders
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own push reminders: insert" on public.push_reminders
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own push reminders: update" on public.push_reminders
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own push reminders: delete" on public.push_reminders
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete
  on public.push_subscriptions, public.notify_settings, public.push_reminders
  to authenticated;
revoke all on public.push_subscriptions, public.notify_settings, public.push_reminders from anon;

-- The daily job's secret: only its hash, in a schema the Data API never
-- shows. Nobody but the two functions below (and you, in the SQL Editor)
-- can read it. Step 33 in SQL_GUIDE.md fills it in.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.push_cron_secret (
  id   boolean primary key default true check (id),
  hash text not null check (length(hash) = 64)
);
revoke all on private.push_cron_secret from public, anon, authenticated;

-- Today's reminders (Philippine time) with the phones to send them to, for
-- the daily job. Marks them sent, skips kinds you turned off and clears
-- reminders older than 30 days. A wrong secret gets nothing.
create function public.push_claim_due(cron_secret text)
returns table (endpoint text, p256dh text, auth text, title text, body text, url text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  on_date date := (now() at time zone 'Asia/Manila')::date;
begin
  if cron_secret is null or not exists (
    select 1 from private.push_cron_secret s
    where s.hash = encode(sha256(convert_to(cron_secret, 'UTF8')), 'hex')
  ) then
    return;
  end if;

  delete from public.push_reminders r where r.send_on < on_date - 30;

  return query
  with due as (
    update public.push_reminders r
    set sent_at = now()
    where r.send_on = on_date
      and r.sent_at is null
      and exists (select 1 from public.push_subscriptions s where s.user_id = r.user_id)
      and coalesce((
        select case r.kind
                 when 'bill' then n.bills
                 when 'payday' then n.payday
                 when 'people' then n.people
                 else true
               end
        from public.notify_settings n
        where n.user_id = r.user_id
      ), true)
    returning r.user_id, r.title, r.body, r.url
  )
  select s.endpoint, s.p256dh, s.auth, d.title, d.body, d.url
  from due d
  join public.push_subscriptions s on s.user_id = d.user_id;
end;
$$;

-- A phone whose push address stopped working (uninstalled, or notifications
-- turned off in the phone's settings): the daily job removes it.
create function public.push_drop_subscription(cron_secret text, gone_endpoint text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if cron_secret is null or not exists (
    select 1 from private.push_cron_secret s
    where s.hash = encode(sha256(convert_to(cron_secret, 'UTF8')), 'hex')
  ) then
    return;
  end if;
  delete from public.push_subscriptions s where s.endpoint = gone_endpoint;
end;
$$;

revoke all on function public.push_claim_due(text) from public;
revoke all on function public.push_drop_subscription(text, text) from public;
grant execute on function public.push_claim_due(text) to anon;
grant execute on function public.push_drop_subscription(text, text) to anon;
