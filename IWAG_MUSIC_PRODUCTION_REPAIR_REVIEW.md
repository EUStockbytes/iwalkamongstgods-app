# IWAG Music production repair — review evidence

Prepared: 9 December 2026

Production baseline: `71adec25abc8e4d2d60e24f29ac5e987e3dfd5ea`

Historical Music commit: `492dc2747c222bd77fb53740baa85676db97ecdd`

Repair commit: `e3649a36f56af3edc063109dc5b78a4dfcf8c732`

Initial review commit: `a7a6a1312459c6e3ae252c0c745142fc3998823a`

Final security-hardening commit: branch HEAD recorded in the completion report

Branch: `codex/music-production-repair`

No push, merge, preview deployment, production deployment, database mutation or Storage mutation has been performed.

## Finding

Production deployment `dpl_FMd1safwVLgVmGEmGuHdjpoBbq4a` is READY at commit `71adec…`. The cancellation commit did not delete Music: its parent lineage never contained `492dc…`. The deployment therefore retained cancellation, billing and Nature functionality while reverting to the legacy Healing Music UI and omitting the Album 1 APIs and “Songs for the Journey” UI.

Live read-only checks returned `404` for `/api/music-catalog` and `/api/music-playback`, `401` for the unauthenticated Nature access route, and `405` for GET requests to the POST-only billing portal and checkout routes.

## Exact repair diff

The exact unified diff is reproducible with:

```powershell
git diff --find-renames 71adec25abc8e4d2d60e24f29ac5e987e3dfd5ea..HEAD --
```

```text
M  iwag-production/SETUP-GUIDE.md
A  iwag-production/api/_lib/music.js
M  iwag-production/api/_lib/nature-entitlement.js
A  iwag-production/api/music-catalog.js
A  iwag-production/api/music-playback.js
M  iwag-production/index.html
M  iwag-production/package.json
A  iwag-production/scripts/inspect-mp3-duration.js
A  iwag-production/scripts/publish-album-one-assets.js
A  iwag-production/scripts/setup-music-storage.js
A  iwag-production/sql/music-setup.sql
M  iwag-production/sw.js
A  iwag-production/tests/music.test.js
M  iwag-production/vercel.json
```

The runtime minimum is the three Music API files, the hardened shared entitlement engine, `index.html`, `sw.js` and `vercel.json`. The remaining files preserve reproducibility, authoritative seed metadata and tests. `package.json` adds scripts only; the repair changes no dependency versions or lockfile entries.

## Review sources

| Evidence | File | SHA-256 |
| --- | --- | --- |
| Catalogue API | [music-catalog.js](iwag-production/api/music-catalog.js) | `93A134C75255EFC6529C7F7C91880390E58C36174FE5660168012C04DE6FE065` |
| Playback API | [music-playback.js](iwag-production/api/music-playback.js) | `62CD01AA4515D22F077E2C415DF1D93A2906BEEB83FEEB90AE91FFA6ACD99D4A` |
| Music validation and signed-URL TTL | [music.js](iwag-production/api/_lib/music.js) | `51E7D417ED43198C545B1184C88F369A475AE568280ED8393F3E50CA5139C58C` |
| Authoritative shared subscriber entitlement | [nature-entitlement.js](iwag-production/api/_lib/nature-entitlement.js) | `E1782EDE4048F1D1F566499928A89134564A428166570276F188869A1AC6BB5B` |
| Routes | [vercel.json](iwag-production/vercel.json) | `F3AE1D344B7886DD5F006085BD2F8E23C69718BE5870433D2875D2A7A198A3C8` |
| Cache exclusions | [sw.js](iwag-production/sw.js) | `CEBA620953863AB73D41D1254F587060312239E2E7FE80A46CE9CE1B1F5EFD9D` |
| Security/regression tests | [music.test.js](iwag-production/tests/music.test.js) | Review with the source above |

The catalogue API exposes published display metadata but never storage object paths. The playback API re-reads track and album publication/access metadata server-side, authenticates premium requests, calls the shared `verifiedEntitlement`, and only then creates a short-lived URL for `iwag-music-private`. URL lifetime is capped at two hours and never exceeds a subscriber’s verified paid-through timestamp.

## Security corrections and live verification

- Access levels now fail closed: only exact `free` and `premium` values are accepted. Missing, null, malformed, case-varied and unexpected values throw before signing; regression coverage includes all of those cases.
- Both the track and its parent album must be published before playback. The catalogue exposes only published albums/tracks and never exposes `storage_object_path`.
- The shared entitlement engine no longer treats a stored Stripe customer/subscription pair as ownership unless the Stripe subscription’s server-controlled `metadata.userId` matches the authenticated profile. Email lookup is used only when Supabase supplies `email_confirmed_at`.
- Playback logs contain only an error name/code, never a bearer token, secret or signed playback URL.
- A rollback-only live user-context test updated all five protected membership fields on one owned profile and returned `protected_rows_mutable_in_rollback_probe = 1`. The transaction was rolled back. This proves current RLS limits rows but does not protect columns.
- Live grants confirm `authenticated` has table-level UPDATE on every profile column. There is no trigger protecting `plan`, `stripe_customer_id`, `stripe_subscription_id`, `subscription_status` or `subscription_current_period_end`.
- Manual administrative entitlement is stored in Supabase Auth `app_metadata`, not `profiles`; ordinary authenticated roles have no write grant on `auth.users`. The repaired engine reads only `app_metadata`, never user-editable metadata.
- There are 333 auth users: 318 with confirmed email and 15 with an unconfirmed email. Therefore an email claim must not be trusted without `email_confirmed_at`; the repaired engine enforces this.

The source hardening makes Music/Nature entitlement fail closed without a database change. A separate approval-gated database defence-in-depth correction is still recommended. The minimal proposed implementation is a `BEFORE INSERT OR UPDATE` trigger on `public.profiles` that, when `current_user = 'authenticated'`, rejects non-default protected values on insert and rejects any change to the five fields above on update. It should be delivered as a reviewed Supabase migration with rollback SQL and tested against checkout/webhook service-role writes. No policy, trigger, grant or production row was changed during this investigation.

### Preview credential blocker

A read-only Vercel environment inventory found that `STRIPE_SECRET_KEY`, the live Stripe price IDs, `STRIPE_WEBHOOK_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` are currently scoped to both `production` and `preview` on the live `project-exbia` project. No values were decrypted. A Git preview must not be triggered in this state: its billing and webhook functions could create live Stripe objects or perform privileged Supabase writes. Before preview approval, re-scope production credentials to production only and supply Stripe test-mode plus least-privilege/non-production Supabase credentials for preview. This configuration change requires separate owner approval and is not included in the source repair.

### Vercel routes added

```json
{ "src": "/api/music-catalog", "dest": "/api/music-catalog.js" },
{ "src": "/api/music-playback", "dest": "/api/music-playback.js" }
```

### Service-worker change

The cache version advances from `iwag-v1.1.1` to `iwag-v1.2.0`. Requests beginning `/api/music-` join premium Nature/API requests in the direct, non-service-worker-cache path. Cross-origin signed `iwag-music-private` Supabase requests use `fetch(..., { cache: 'no-store' })` and are never inserted into the Cache API. Native Media3 uses no persistent application media cache.

## Cancellation and regression verification

- The repair changes neither `api/create-billing-portal-session.js` nor the underlying Nature/billing runtime files.
- The shared conflict was resolved so entitlement refreshes in the `checking` state interrupt neither protected Nature nor protected Music playback.
- `npm test`: **34/34 passed** — 8 billing/cancellation, 9 Music and 17 Nature/security tests.
- The billing tests confirm authenticated customer ownership, POST-only access, the cancellation UI/route and paid-period-end language.
- The Nature tests confirm Annual/Divine/manual `app_metadata` access, cancellation paid-through access, expiry denial, token binding, protected range delivery and cache protection.
- `npm run build`: passed with Vite 5.4.21 after the final hardening changes.

## Supabase catalogue and Storage state: no Music changes required

A read-only production query confirmed:

- Published album `album-01`, **Still I Rise**.
- Exactly 10 published tracks in the authoritative order.
- Track 1 is `free`; Tracks 2–10 are `premium`.
- All paths use `albums/album-01-still-i-rise/*.mp3`.
- `iwag-music-private` is private and contains exactly 10 audio objects.
- `iwag-music-artwork` is public and contains one artwork object.
- An unauthenticated direct object request to `iwag-music-private` returned HTTP 400; the bucket has no ordinary object-read policy.
- No invalid/null Music access-level rows exist.

Do not run `music-setup.sql` or the upload scripts during this repair deployment. The missing Music layer is source/deployment only. The profile-column finding above is a separate security remediation and is not required for safe Music restoration because the repaired source no longer trusts mutable fields alone.

## Inherited npm audit findings

The four previously reported production package nodes were inherited from the baseline and were not introduced or changed by this repair. A separate branch, `codex/dependency-remediation`, removes the unused React/Router stack and updates `ws` to `8.23.1`; its commit is recorded in the completion report.

| Package | Severity | Advisory identifiers | Observed production exploitability | Recommended separate remediation |
| --- | --- | --- | --- | --- |
| `@remix-run/router@1.23.2` | Moderate | [GHSA-2j2x-hqr9-3h42](https://github.com/advisories/GHSA-2j2x-hqr9-3h42) | No source imports React Router and the static build does not bundle it; the affected redirect API is unreachable in the current app. | Remove the unused React/Router dependencies in a dedicated PR, or migrate to a reviewed fixed Router release. |
| `react-router@6.30.3` | High aggregate | [GHSA-wrjc-x8rr-h8h6](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6), [GHSA-337j-9hxr-rhxg](https://github.com/advisories/GHSA-337j-9hxr-rhxg), [GHSA-2j2x-hqr9-3h42](https://github.com/advisories/GHSA-2j2x-hqr9-3h42), [GHSA-7m2v-44vx-v55w](https://github.com/advisories/GHSA-7m2v-44vx-v55w), [GHSA-x8j4-g9rr-8j87](https://github.com/advisories/GHSA-x8j4-g9rr-8j87) | No `Link`, `useNavigate`, SSR hydration, `matchPath` or `matchRoutes` usage exists, so the vulnerable code is not on a request path. | Prefer removal because React Router is unused. An upgrade to the fixed major is breaking and must be isolated and tested. |
| `react-router-dom@6.30.3` | Moderate | [GHSA-jjmj-jmhj-qwj2](https://github.com/advisories/GHSA-jjmj-jmhj-qwj2), plus inherited Router advisories | Direct dependency but unused and not bundled; no current redirect/XSS path was found. | Remove it with the other unused React dependencies in the separate dependency PR. |
| `ws@8.19.0` via `@supabase/realtime-js@2.93.0` | High | [GHSA-58qx-3vcg-4xpx](https://github.com/advisories/GHSA-58qx-3vcg-4xpx), [GHSA-96hv-2xvq-fx4p](https://github.com/advisories/GHSA-96hv-2xvq-fx4p), [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | The server functions use Supabase Auth/REST/Storage only; no Realtime channel or WebSocket call exists. | Resolved separately with compatible `ws@8.23.1`; no Supabase major upgrade or force-fix. |

The separate dependency branch also updates compatible Rollup/PostCSS/Nanoid/source-map transitive versions. Current audit then reports only Vite 5/esbuild development-server findings; they are not production runtime dependencies, and npm proposes a Vite 8 major upgrade, so they remain deliberately unresolved pending a separate compatibility review. Do not use `npm audit fix --force`.

## Approval-gated deployment and rollback plan

1. **Permanent source lineage first:** after approval, push `codex/music-production-repair` and open a PR into the current GitHub `main`. Never deploy this local worktree directly.
2. Update the branch from the latest GitHub `main`, resolve only reviewed conflicts, rerun all 34 tests, the production build and `git diff --check`.
3. Require PR review and verify the PR diff is the range above plus any explicitly approved conflict resolution. Ensure the final GitHub main tree contains the Music APIs/routes even if the PR is squash-merged.
4. Before triggering a Git preview, obtain owner approval to restrict live Stripe/Supabase secrets to production and configure test-mode/scoped preview credentials. Then validate anonymous catalogue/free-track checks and designated test fixtures for premium, Annual/Divine, owner/admin, cancel-at-period-end and expired access. Do not call checkout, portal or webhook routes against live credentials.
5. Record the current production rollback target: `dpl_FMd1safwVLgVmGEmGuHdjpoBbq4a` (`71adec…`).
6. Merge the approved PR into GitHub `main`. Release only the Vercel deployment produced from that reviewed main commit; verify its Git SHA before promotion/domain assignment.
7. Post-release smoke test the home UI, both Music APIs, free and premium playback, seeking, billing portal/cancellation, and Nature playback. Confirm no MP3 entered Git/Vercel.
8. **Rollback if required:** immediately restore/promote `dpl_FMd1safwVLgVmGEmGuHdjpoBbq4a`, then create and merge a normal Git revert on `main`. Do not reset or rewrite main. This keeps live production and permanent source history aligned and prevents a later deployment from silently reintroducing the failed repair.

Approval is required before push, PR creation, merge, preview/production deployment, promotion or rollback.
