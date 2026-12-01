-- Phone notifications: the daily job's two functions. Like the widget's,
-- they run with the owner's rights and signed-out callers may run them, so
-- the job's secret is the only thing standing between a stranger and
-- everyone's reminders and push addresses.
-- Run with `npm run test:db` (needs `npm run db:start` first).
begin;
create extension if not exists pgtap with schema extensions;

insert into private.push_cron_secret (hash)
  values (encode(sha256(convert_to('the-cron-secret', 'UTF8')), 'hex'));

-- Two users with a phone each. A has a bill due today, one due tomorrow,
-- and a payday today (turned off); B has a bill today but no phone.
create function pg_temp.seed(uid uuid, with_phone boolean) returns void
language plpgsql as $$
declare
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  insert into auth.users (id, email) values (uid, uid || '@example.com');
  if with_phone then
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
      values (uid, 'https://fcm.googleapis.com/fcm/send/' || uid, repeat('B', 87), repeat('a', 22));
  end if;
  insert into public.push_reminders (user_id, send_on, kind, source, title, body, url) values
    (uid, today, 'bill', 'bill|today', 'Rent due today', '₱8,000', '/plan/payments'),
    (uid, today + 1, 'bill', 'bill|tomorrow', 'Meralco due tomorrow', '₱2,450', '/plan/payments'),
    (uid, today, 'payday', 'payday|today', 'Payday', '₱18,500', '/'),
    (uid, today - 40, 'bill', 'bill|old', 'Old', '', '/plan/payments');
end $$;

select pg_temp.seed('11111111-1111-1111-1111-111111111111', true);
select pg_temp.seed('22222222-2222-2222-2222-222222222222', false);
insert into public.notify_settings (user_id, payday)
  values ('11111111-1111-1111-1111-111111111111', false);

select plan(11);

-- As a signed-out caller, the way the daily job calls them.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select is_empty($$ select * from public.push_claim_due('wrong') $$,
                'push_claim_due: a wrong secret gets nothing');
select is_empty($$ select * from public.push_claim_due('') $$,
                'push_claim_due: an empty secret gets nothing');
select is_empty($$ select * from public.push_claim_due(null) $$,
                'push_claim_due: no secret gets nothing');

select results_eq(
  $$ select title, endpoint from public.push_claim_due('the-cron-secret') $$,
  $$ values ('Rent due today'::text,
             'https://fcm.googleapis.com/fcm/send/11111111-1111-1111-1111-111111111111'::text) $$,
  'push_claim_due: only today''s reminders, of kinds turned on, for users with a phone'
);

select is_empty($$ select * from public.push_claim_due('the-cron-secret') $$,
                'push_claim_due: a reminder is only ever handed out once');

select throws_ok('select count(*) from public.push_subscriptions', '42501', null,
                 'push_subscriptions: signed-out callers still can''t read the phones');
select throws_ok('select count(*) from private.push_cron_secret', '42501', null,
                 'push_cron_secret: or the secret''s hash');

select public.push_drop_subscription('wrong',
  'https://fcm.googleapis.com/fcm/send/11111111-1111-1111-1111-111111111111');

reset role;

select is((select count(*) from public.push_reminders where source = 'bill|tomorrow'), 2::bigint,
          'push_claim_due: tomorrow''s reminders wait for tomorrow');
select is((select count(*) from public.push_reminders where source = 'bill|old'), 0::bigint,
          'push_claim_due: reminders older than 30 days are cleared');
select is((select count(*) from public.push_subscriptions), 1::bigint,
          'push_drop_subscription: a wrong secret removes nothing');

set local role anon;
select public.push_drop_subscription('the-cron-secret',
  'https://fcm.googleapis.com/fcm/send/11111111-1111-1111-1111-111111111111');
reset role;

select is((select count(*) from public.push_subscriptions), 0::bigint,
          'push_drop_subscription: the right secret removes the phone that''s gone');

select * from finish();
rollback;
