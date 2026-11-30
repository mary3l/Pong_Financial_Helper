-- Pay yourself first: save a set amount on every payday. Run once in
-- Supabase after 0031: SQL Editor > New query > paste > Run.
--
-- A recurring_items row with kind 'saving' moves `amount` from a spending
-- wallet (account_id, optional: picked when you set it aside) into the
-- savings wallet in to_account_id on every payday. It falls on the payday's
-- dates, whatever they are now, so its own frequency/day1 are only filled in
-- to satisfy the schedule checks (monthly on the 1st) and never read.
-- Set aside logs a transfer, never spending, and links it in bill_payments
-- the way a paid bill is.

alter table public.recurring_items drop constraint recurring_items_kind_check;
alter table public.recurring_items
  add constraint recurring_items_kind_check
    check (kind in ('payday', 'bill', 'income', 'saving'));

-- Only ever one of your own wallets. A wallet can only be deleted while it
-- has never been used, and then its payday saving goes with it.
alter table public.recurring_items
  add column to_account_id uuid,
  add constraint recurring_items_to_account_fkey foreign key (to_account_id, user_id)
    references public.accounts (id, user_id) on delete cascade,
  add constraint recurring_items_saving_to_check
    check (kind <> 'saving' or to_account_id is not null);

-- One payday saving per savings wallet.
create unique index recurring_items_one_saving_idx
  on public.recurring_items (user_id, to_account_id) where kind = 'saving';

comment on column public.recurring_items.to_account_id is
  'kind saving: the savings wallet each payday''s amount goes into.';
