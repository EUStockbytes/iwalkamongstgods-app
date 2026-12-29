-- Review and test in isolated staging. Do not apply automatically.
begin;
-- Dashboard counters only, no new privileges on membership or billing columns.
alter table public.profiles
  add column if not exists total_meditations integer not null default 0,
  add column if not exists total_minutes integer not null default 0,
  add column if not exists affirmations_generated integer not null default 0;
grant update(total_meditations,total_minutes,affirmations_generated) on public.profiles to authenticated;
create table public.store_subscriptions (
  channel text not null check (channel in ('apple','google')),
  environment text not null check (environment in ('Sandbox','Production')),
  original_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  transaction_id text not null,
  product text not null,
  plan text not null check (plan in ('divine','annual')),
  state text not null check (state in ('active','grace','retry','expired','revoked')),
  expires_at timestamptz not null,
  checked_at timestamptz not null,
  primary key(channel,environment,original_id)
);
create index store_owner on public.store_subscriptions(user_id,environment,expires_at);
alter table public.store_subscriptions enable row level security;
revoke all on public.store_subscriptions from public, anon, authenticated;
grant select,insert,update on public.store_subscriptions to service_role;

-- A verified transaction lineage can only belong to one auth UUID.
-- Replays update a single snapshot, never extend the Apple-supplied expiry.
create function public.save_store_status(snapshot jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare v public.store_subscriptions;
begin
  v := jsonb_populate_record(null::public.store_subscriptions,snapshot);
  insert into public.store_subscriptions as existing select v.*
    on conflict (channel,environment,original_id) do update set
    transaction_id=excluded.transaction_id, product=excluded.product,
    plan=excluded.plan, state=excluded.state, expires_at=excluded.expires_at,
    checked_at=excluded.checked_at
    where existing.user_id=excluded.user_id and existing.checked_at<=excluded.checked_at;
  if not found and not exists (
    select 1 from public.store_subscriptions s where s.channel=v.channel
    and s.environment=v.environment and s.original_id=v.original_id and s.user_id=v.user_id
  ) then raise exception 'Store ownership conflict'; end if;
end $$;
revoke all on function public.save_store_status(jsonb) from public,anon,authenticated;
grant execute on function public.save_store_status(jsonb) to service_role;
-- Check the verified JWT's own session, not a later login on a different device.
create function public.recent_ios_session(subject_id uuid, login_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.sessions s where s.id = login_id
    and s.user_id = subject_id and s.created_at > now() - interval '5 minutes'
    and (s.not_after is null or s.not_after > now()));
$$;
revoke all on function public.recent_ios_session(uuid,uuid) from public,anon,authenticated;
grant execute on function public.recent_ios_session(uuid,uuid) to service_role;
commit;
