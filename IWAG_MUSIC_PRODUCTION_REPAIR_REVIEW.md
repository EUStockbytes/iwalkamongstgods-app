# IWAG Music production repair — review evidence

Prepared: 9 December 2026

Production baseline: `71adec25abc8e4d2d60e24f29ac5e987e3dfd5ea`

Historical Music commit: `492dc2747c222bd77fb53740baa85676db97ecdd`

Repair commit: `e3649a36f56af3edc063109dc5b78a4dfcf8c732`

Branch: `codex/music-production-repair`

No push, merge, preview deployment, production deployment, database mutation or Storage mutation has been performed.

## Finding

Production deployment `dpl_FMd1safwVLgVmGEmGuHdjpoBbq4a` is READY at commit `71adec…`. The cancellation commit did not delete Music: its parent lineage never contained `492dc…`. The deployment therefore retained cancellation, billing and Nature functionality while reverting to the legacy Healing Music UI and omitting the Album 1 APIs and “Songs for the Journey” UI.

Live read-only checks returned `404` for `/api/music-catalog` and `/api/music-playback`, `401` for the unauthenticated Nature access route, and `405` for GET requests to the POST-only billing portal and checkout routes.

## Exact repair diff

The exact unified diff is reproducible with:

```powershell
git diff --find-renames 71adec25abc8e4d2d60e24f29ac5e987e3dfd5ea..e3649a36f56af3edc063109dc5b78a4dfcf8c732 --
```

Net change: 13 files, 950 insertions, 146 deletions.

```text
M  iwag-production/SETUP-GUIDE.md
A  iwag-production/api/_lib/music.js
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

The runtime minimum is the three API files plus `index.html`, `sw.js` and `vercel.json`. The remaining files preserve reproducibility, authoritative seed metadata and tests. `package.json` adds scripts only; the repair changes no dependency versions or lockfile entries.

## Review sources

| Evidence | File | SHA-256 |
| --- | --- | --- |
| Catalogue API | [music-catalog.js](iwag-production/api/music-catalog.js) | `93A134C75255EFC6529C7F7C91880390E58C36174FE5660168012C04DE6FE065` |
| Playback API | [music-playback.js](iwag-production/api/music-playback.js) | `7A148932AD4ADE9E84628EDC2609BC30ECCB51CD4C2ED2845C9151633CE96EAB` |
| Music validation and signed-URL TTL | [music.js](iwag-production/api/_lib/music.js) | `5A46DE78CE3E9C07121D5B327274E657B847A327A7EFA37E3A92BF30A88BA9F8` |
| Authoritative shared subscriber entitlement | [nature-entitlement.js](iwag-production/api/_lib/nature-entitlement.js) | `F5C7B78410883D84AA81730F2E25D7A583752E96BE81D3F92C89D1FA307A0F14` |
| Routes | [vercel.json](iwag-production/vercel.json) | `F3AE1D344B7886DD5F006085BD2F8E23C69718BE5870433D2875D2A7A198A3C8` |
| Cache exclusions | [sw.js](iwag-production/sw.js) | `471397D454FF2F55841122C455C314A0B027049CFED868410E84EA8ACC130B87` |
| Security/regression tests | [music.test.js](iwag-production/tests/music.test.js) | Review with the source above |

The catalogue API exposes published display metadata but never storage object paths. The playback API re-reads track and album publication/access metadata server-side, authenticates premium requests, calls the existing `verifiedEntitlement`, and only then creates a short-lived URL for `iwag-music-private`. URL lifetime is capped at two hours and never exceeds a subscriber’s verified paid-through timestamp.

### Vercel routes added

```json
{ "src": "/api/music-catalog", "dest": "/api/music-catalog.js" },
{ "src": "/api/music-playback", "dest": "/api/music-playback.js" }
```

### Service-worker change

The cache version advances from `iwag-v1.1.1` to `iwag-v1.2.0`. Requests beginning `/api/music-` join premium Nature/API requests in the direct, non-service-worker-cache path. This prevents catalogue, entitlement and signed playback responses from being served from a stale or public cache.

## Cancellation and regression verification

- The repair changes neither `api/create-billing-portal-session.js` nor the underlying Nature/billing runtime files.
- The shared conflict was resolved so entitlement refreshes in the `checking` state interrupt neither protected Nature nor protected Music playback.
- `npm test`: **32/32 passed** — 8 billing/cancellation, 8 Music and 16 Nature/security tests.
- `npm run build`: passed with Vite 5.4.21.
- The billing tests confirm authenticated customer ownership, POST-only access, the cancellation UI/route and paid-period-end language.
- The Nature tests confirm Annual/Divine/manual `app_metadata` access, cancellation paid-through access, expiry denial, token binding, protected range delivery and cache protection.
- Worktree was clean after testing.

## Supabase state: no changes required

A read-only production query confirmed:

- Published album `album-01`, **Still I Rise**.
- Exactly 10 published tracks in the authoritative order.
- Track 1 is `free`; Tracks 2–10 are `premium`.
- All paths use `albums/album-01-still-i-rise/*.mp3`.
- `iwag-music-private` is private and contains exactly 10 audio objects.
- `iwag-music-artwork` is public and contains one artwork object.

Do not run `music-setup.sql` or the upload scripts during this repair deployment. The missing layer is source/deployment only.

## Inherited npm audit findings

`npm audit --omit=dev` reports four affected package nodes. They are present in the baseline lockfile and were not introduced or changed by this repair.

| Package | Severity | Advisory identifiers | Observed production exploitability | Recommended separate remediation |
| --- | --- | --- | --- | --- |
| `@remix-run/router@1.23.2` | Moderate | [GHSA-2j2x-hqr9-3h42](https://github.com/advisories/GHSA-2j2x-hqr9-3h42) | No source imports React Router and the static build does not bundle it; the affected redirect API is unreachable in the current app. | Remove the unused React/Router dependencies in a dedicated PR, or migrate to a reviewed fixed Router release. |
| `react-router@6.30.3` | High aggregate | [GHSA-wrjc-x8rr-h8h6](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6), [GHSA-337j-9hxr-rhxg](https://github.com/advisories/GHSA-337j-9hxr-rhxg), [GHSA-2j2x-hqr9-3h42](https://github.com/advisories/GHSA-2j2x-hqr9-3h42), [GHSA-7m2v-44vx-v55w](https://github.com/advisories/GHSA-7m2v-44vx-v55w), [GHSA-x8j4-g9rr-8j87](https://github.com/advisories/GHSA-x8j4-g9rr-8j87) | No `Link`, `useNavigate`, SSR hydration, `matchPath` or `matchRoutes` usage exists, so the vulnerable code is not on a request path. | Prefer removal because React Router is unused. An upgrade to the fixed major is breaking and must be isolated and tested. |
| `react-router-dom@6.30.3` | Moderate | [GHSA-jjmj-jmhj-qwj2](https://github.com/advisories/GHSA-jjmj-jmhj-qwj2), plus inherited Router advisories | Direct dependency but unused and not bundled; no current redirect/XSS path was found. | Remove it with the other unused React dependencies in the separate dependency PR. |
| `ws@8.19.0` via `@supabase/realtime-js@2.93.0` | High | [GHSA-58qx-3vcg-4xpx](https://github.com/advisories/GHSA-58qx-3vcg-4xpx), [GHSA-96hv-2xvq-fx4p](https://github.com/advisories/GHSA-96hv-2xvq-fx4p), [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | The server functions use Supabase Auth/REST/Storage only; no Realtime channel or WebSocket call exists. The vulnerable WebSocket path is not invoked, but the transitive package should still be updated. | In a separate PR, pin a reviewed current `@supabase/supabase-js` and lockfile that resolves `ws >= 8.23.0`, or use a reviewed targeted override; run the full 32-test suite and build. |

The npm severity ratings remain important, but the current source search found no reachable React Router or WebSocket execution path. Do not use `npm audit fix --force` on this repair branch.

## Approval-gated deployment and rollback plan

1. **Permanent source lineage first:** after approval, push `codex/music-production-repair` and open a PR into the current GitHub `main`. Never deploy this local worktree directly.
2. Update the branch from the latest GitHub `main`, resolve only reviewed conflicts, rerun all 32 tests, the production build and `git diff --check`.
3. Require PR review and verify the PR diff is the range above plus any explicitly approved conflict resolution. Ensure the final GitHub main tree contains the Music APIs/routes even if the PR is squash-merged.
4. Use the Git-connected PR preview for anonymous catalogue/free-track checks and designated test accounts for premium, Annual/Divine, owner/admin, cancel-at-period-end and expired access.
5. Record the current production rollback target: `dpl_FMd1safwVLgVmGEmGuHdjpoBbq4a` (`71adec…`).
6. Merge the approved PR into GitHub `main`. Release only the Vercel deployment produced from that reviewed main commit; verify its Git SHA before promotion/domain assignment.
7. Post-release smoke test the home UI, both Music APIs, free and premium playback, seeking, billing portal/cancellation, and Nature playback. Confirm no MP3 entered Git/Vercel.
8. **Rollback if required:** immediately restore/promote `dpl_FMd1safwVLgVmGEmGuHdjpoBbq4a`, then create and merge a normal Git revert on `main`. Do not reset or rewrite main. This keeps live production and permanent source history aligned and prevents a later deployment from silently reintroducing the failed repair.

Approval is required before push, PR creation, merge, preview/production deployment, promotion or rollback.
