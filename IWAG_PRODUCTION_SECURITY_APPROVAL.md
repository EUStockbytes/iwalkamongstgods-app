# IWAG production security approval package

Prepared: 9 December 2026  
Branch: `codex/music-production-repair`  
Verified production baseline: `71adec25abc8e4d2d60e24f29ac5e987e3dfd5ea`  
Music repair/hardening: `1acbc2f79ff1b2de4fd0403918bd076321e1c12a`  
Cross-path Stripe ownership hardening: `99dc9afff09efc9ce1bf3d4aa84dc513fe3d3758`  
Separate dependency remediation (not included here): `bfd6614739922f36b392d7e239d3400aa16bc7a5`

No branch was pushed or merged. No preview or production deployment was created. No live database, Stripe, Storage, subscription, Vercel environment variable or production data was changed.

## Approval decision

Approve these as one ordered release:

1. apply the reviewed profile-column migration below;
2. merge the reviewed source commits into GitHub `main` so the repair is permanent source lineage;
3. isolate Vercel preview credentials before creating a preview;
4. validate the preview, then release only the deployment built from the reviewed `main` commit.

The source must not be deployed before the database restriction if legacy stored Stripe pairs are later treated as authoritative. The current source remains fail-closed and accepts legacy subscribers through confirmed email ownership, so no subscription mutation or metadata backfill is required.

## Finding and compatibility evidence

The current profile RLS policies restrict rows to `auth.uid() = id`, but `anon` and `authenticated` have table-level `INSERT` and `UPDATE` grants over every column. A rollback-only authenticated test proved that `plan`, both Stripe IDs, `subscription_status`, and `subscription_current_period_end` are writable. There is no protective trigger.

Read-only production consistency checks found:

- 333 profiles; 15 paid-plan rows; 13 active paid rows.
- All 13 active paid profiles have confirmed Supabase Auth email, matching profile/Auth email, and a complete `cus_…`/`sub_…` pair.
- No malformed Stripe ID prefixes; one customer-only profile; two annual rows with null status and incomplete pairs.
- Stripe metadata completeness cannot be proven from Supabase alone. The code therefore does not require `subscription.metadata.userId` exclusively: immutable metadata is preferred, while legacy records are accepted only when the Stripe customer email matches the confirmed Supabase Auth email.

This avoids denying legitimate older subscribers lacking `metadata.userId` without weakening ownership or altering subscriptions.

## Exact source review diff

Complete production repair and hardening:

```powershell
git diff --find-renames 71adec25abc8e4d2d60e24f29ac5e987e3dfd5ea..99dc9afff09efc9ce1bf3d4aa84dc513fe3d3758 -- iwag-production
```

Final security-sensitive delta after the preserved Music commit:

```powershell
git diff 1acbc2f79ff1b2de4fd0403918bd076321e1c12a..99dc9afff09efc9ce1bf3d4aa84dc513fe3d3758 -- \
  iwag-production/api/create-billing-portal-session.js \
  iwag-production/api/create-checkout-session.js \
  iwag-production/api/stripe-webhook.js \
  iwag-production/tests
```

Security-sensitive behaviour:

- `api/_lib/nature-entitlement.js`: shared by Nature and Music; verified Auth email only; exact Stripe metadata or owned Stripe customer; active paid price and paid-through time required.
- `api/music-playback.js`: re-reads published/access metadata, calls shared entitlement, caps signed URL lifetime, emits `no-store`.
- `api/create-billing-portal-session.js`: a mutable profile customer ID is never sufficient; customer metadata or confirmed Auth email must prove ownership. Legacy stored subscription IDs are accepted only after that proof.
- `api/create-checkout-session.js`: uses confirmed Auth email, rejects an attacker-written profile customer ID unless Stripe metadata/email independently matches, and writes `userId` into new Checkout/subscription metadata.
- `api/stripe-webhook.js`: signed webhooks use metadata first; legacy email fallback is cross-checked against `auth.users`; mutable profile Stripe IDs are not profile-resolution or customer-collection authority.
- `api/stripe-webhook.js` still uses the service role for the legitimate authoritative profile update path.
- Subscriber cancellation remains in `api/create-billing-portal-session.js`, the front-end cancellation control and Vercel route; tests cover POST-only access, ownership, paid-period language and portal creation.

## Forward migration SQL

This is the minimum database correction. It changes grants, not data or RLS policy, and preserves the existing signup trigger and service-role webhook updates.

```sql
begin;

-- Remove broad client writes, then restore only ordinary profile fields.
revoke insert, update on table public.profiles from anon, authenticated;

grant insert (
  id,
  email,
  display_name,
  highest_affirmation_completed,
  last_affirmation_completed_at
) on table public.profiles to authenticated;

grant update (
  email,
  display_name,
  highest_affirmation_completed,
  last_affirmation_completed_at
) on table public.profiles to authenticated;

-- Trigger functions must not be callable as exposed RPCs.
alter function public.handle_new_user() set search_path = pg_catalog, public;
alter function public.handle_updated_at() set search_path = pg_catalog, public;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_updated_at() from public, anon, authenticated;

commit;
```

Protected fields are `plan`, `stripe_customer_id`, `stripe_subscription_id`, `subscription_status`, and `subscription_current_period_end`. `created_at`, `updated_at`, and `id` also cease to be directly updateable. Defaults still permit an authenticated insert that omits protected columns; the normal `auth.users` signup trigger runs as the `postgres`-owned security-definer function and inserts `plan = 'free'`. The service role retains table-level writes.

Affected RLS policies: **none**. Existing own-profile SELECT/INSERT/UPDATE policies remain unchanged and continue to constrain rows after column privilege checks.

## Exact rollback SQL

```sql
begin;

revoke insert (
  id,
  email,
  display_name,
  highest_affirmation_completed,
  last_affirmation_completed_at
) on table public.profiles from authenticated;

revoke update (
  email,
  display_name,
  highest_affirmation_completed,
  last_affirmation_completed_at
) on table public.profiles from authenticated;

-- Restore the pre-migration broad grants exactly.
grant insert, update on table public.profiles to anon, authenticated;

alter function public.handle_new_user() reset search_path;
alter function public.handle_updated_at() reset search_path;
grant execute on function public.handle_new_user() to public, anon, authenticated;
grant execute on function public.handle_updated_at() to public, anon, authenticated;

commit;
```

Rollback deliberately restores the vulnerable state and is for emergency compatibility only.

## Approval test SQL (preview/staging only)

Run after the forward migration on an isolated Supabase project/branch. The transaction creates no lasting rows.

```sql
begin;

create temporary table security_test_ids(id uuid primary key);
insert into security_test_ids values (gen_random_uuid()), (gen_random_uuid());

create or replace function pg_temp.expect_denied(command text)
returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when insufficient_privilege then
    return;
  end;
  raise exception 'expected insufficient_privilege for: %', command;
end;
$$;

-- Seed one own-profile row as an authoritative server role.
insert into public.profiles(id, email, plan)
select id, 'security-test@example.invalid', 'free'
from security_test_ids order by id limit 1;

select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', (select id::text from security_test_ids order by id limit 1),
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

-- UPDATE, INSERT and UPSERT attempts against every membership authority must fail.
select pg_temp.expect_denied(format(
  'update public.profiles set plan = %L, stripe_customer_id = %L, stripe_subscription_id = %L, subscription_status = %L, subscription_current_period_end = now() where id = %L',
  'annual', 'cus_attacker', 'sub_attacker', 'active',
  (select id::text from security_test_ids order by id limit 1)
));

select pg_temp.expect_denied(format(
  'insert into public.profiles(id,email,plan,stripe_customer_id,stripe_subscription_id,subscription_status,subscription_current_period_end) values (%L,%L,%L,%L,%L,%L,now())',
  (select id::text from security_test_ids order by id desc limit 1),
  'security-test-2@example.invalid', 'annual', 'cus_attacker', 'sub_attacker', 'active'
));

select pg_temp.expect_denied(format(
  'insert into public.profiles(id,email,plan) values (%L,%L,%L) on conflict(id) do update set plan=excluded.plan',
  (select id::text from security_test_ids order by id limit 1),
  'security-test@example.invalid', 'annual'
));

select pg_temp.expect_denied('select public.handle_new_user()');

-- Ordinary own-profile progress remains writable.
update public.profiles
set display_name = 'Security Test',
    highest_affirmation_completed = 1,
    last_affirmation_completed_at = now()
where id = auth.uid()
returning id, display_name, highest_affirmation_completed;

reset role;
set local role service_role;

-- Authoritative server-side subscription management remains writable.
update public.profiles
set plan = 'annual',
    stripe_customer_id = 'cus_server_test',
    stripe_subscription_id = 'sub_server_test',
    subscription_status = 'active',
    subscription_current_period_end = now() + interval '1 month'
where id = (select id from security_test_ids order by id limit 1)
returning id, plan, subscription_status;

reset role;
rollback;
```

Also run the source suite and preview API checks: anonymous premium playback 401/403; authenticated stolen-ID fixtures denied; legacy confirmed-email fixture entitled; service-role webhook fixture updates one profile; cancellation portal opens only the owned customer.

## Vercel environment isolation plan

Current inventory (names/scopes only): the live `project-exbia` project has both live and test Stripe variables plus Supabase service credentials scoped to **production and preview**. The second `iwalkamongstgods-app` project has no environment variables. No values were read.

Required scopes:

| Runtime name | Production | Preview |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | live restricted key | Stripe test-mode key |
| `STRIPE_MONTHLY_PRICE_ID` | live price | test price |
| `STRIPE_ANNUAL_PRICE_ID` | live price | test price |
| `STRIPE_WEBHOOK_SECRET` | live endpoint secret | separate preview/test endpoint secret |
| `SUPABASE_URL` | production project | isolated preview project/branch |
| `SUPABASE_SERVICE_ROLE_KEY` | production service role | isolated preview service role |
| `VITE_SUPABASE_URL` | production project | isolated preview project/branch |
| `VITE_SUPABASE_ANON_KEY` | production publishable/anon key | isolated preview publishable/anon key |

`STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_MONTHLY_PRICE_ID`, `STRIPE_TEST_ANNUAL_PRICE_ID`, and `STRIPE_TEST_WEBHOOK_SECRET` may remain preview-only for the explicit `*-test` endpoints, but they do not isolate the real route names above.

Existing Stripe test-mode credentials mean Stripe preview isolation needs no purchase. No isolated Supabase preview service currently exists. A read-only/UI preview is possible now, but full end-to-end preview writes are **not safe** while preview points at production Supabase. A local Supabase stack costs nothing for local tests; a Vercel preview needs a separate existing/free-quota Supabase project or an approved branch (branch compute may incur cost). Do not create or purchase it without approval.

## Verification and release/rollback plan

- Source tests: **40/40 passed** after cross-path hardening.
- Vite production build: passed with Vite 5.4.21.
- No Music catalogue row or Storage object change is required: production already has the authoritative published 10-track album, private 10-object audio bucket and public artwork.
- Dependency remediation stays independent at `bfd6614739922f36b392d7e239d3400aa16bc7a5`; do not force-fix or upgrade Vite major.

After approval: push the review branch, open a reviewed PR into current GitHub `main`, update from main, rerun tests/build/diff, apply the database migration, isolate preview environments, validate preview, then merge and release only from the resulting main commit. Never deploy this local worktree directly.

Rollback target is Vercel deployment `dpl_FMd1safwVLgVmGEmGuHdjpoBbq4a` at `71adec25abc8e4d2d60e24f29ac5e987e3dfd5ea`. If rollback is required, promote that deployment and immediately merge a normal Git revert on `main`; do not rewrite history. Database rollback should be used only if source rollback plus operational validation cannot preserve legitimate profile updates.

Approval remains required for migration, Vercel environment changes, push, PR, merge, preview, production deployment, promotion or rollback.
