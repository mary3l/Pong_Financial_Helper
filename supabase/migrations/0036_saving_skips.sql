-- Skip one payday saving when you're short. Run once in Supabase after 0035:
-- SQL Editor > New query > paste > Run.
--
-- A payday saving (0032) falls on every payday. A row here leaves out one of
-- those dates: it's not owed, not late and not held back from Safe to spend.
-- Every other payday still saves. Undo deletes the row.

create table public.saving_skips (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The payday saving. Removing it removes its skips.
  recurring_item_id uuid not null,
  -- The payday it's skipped on.
  due_on            date not null,
  created_at        timestamptz not null default now(),

  foreign key (recurring_item_id, user_id)
    references public.recurring_items (id, user_id) on delete cascade,
  unique (recurring_item_id, due_on)
);

create index saving_skips_user_due_idx on public.saving_skips (user_id, due_on);

alter table public.saving_skips enable row level security;

create policy "own saving skips" on public.saving_skips
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.saving_skips to authenticated;
revoke all on public.saving_skips from anon;

comment on table public.saving_skips is
  'Paydays a payday saving (recurring_items kind saving) is skipped on.';
