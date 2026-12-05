-- A grocery list, planned at home before a trip. Run once in Supabase after 0033.
--
-- One ongoing list per person: each row is a thing to buy. Pong prices it
-- from what you've scanned before (product_prices, 0007) and checks the
-- total against what's left in your groceries budget. In Grocery mode the
-- list is a checklist: scanning an item ticks it, and finishing the trip
-- takes ticked items off. Nice-to-haves (must_have false) are what Pong
-- suggests dropping when the list is over budget.

create table public.grocery_list_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  qty        numeric(8, 2) not null default 1 check (qty > 0 and qty <= 999),
  -- Your own guess at the price; null lets Pong use the price it remembers.
  price      numeric(12, 2) check (price is null or (price >= 0 and price <= 99999999.99)),
  must_have  boolean not null default true,
  ticked     boolean not null default false,
  -- The scanned product it is, when it is one. Deleting the product keeps
  -- the item by name and clears only this link.
  product_id uuid,
  created_at timestamptz not null default now(),
  foreign key (product_id, user_id)
    references public.products (id, user_id) on delete set null (product_id)
);

create index grocery_list_items_user_idx on public.grocery_list_items (user_id, created_at);

alter table public.grocery_list_items enable row level security;

create policy "own grocery list" on public.grocery_list_items
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.grocery_list_items to authenticated;
revoke all on public.grocery_list_items from anon;
