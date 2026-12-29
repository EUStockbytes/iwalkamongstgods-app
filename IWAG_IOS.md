# IWAG · iPhone engineering and release guide

The iPhone work lives on feature/iwag-ios, forked from bb48856e, with the approved Android Build 4 interface and artwork from c8741f0. Only iOS sources, the shared server, protected web rendering, dependency locks and a branch-specific workflow change. Do not copy Android signing material, private recordings, Apple credentials or customer information into the repository.

## Reproduce the build

Use a Mac with a compatible Xcode, iOS SDK and simulator runtime. The verification environment uses Xcode 26.6. Apple's [submission minimum](https://developer.apple.com/support/upcoming-requirements/requirement-20260428a/) is Xcode 26 and iOS 26 SDK or later. Deployment target 16.0 is a separate setting for supported iPhones. Install Node 26 and npm. From the repository root run

```sh
git switch feature/iwag-ios
bash ios/scripts/verify-mac.sh
npm --prefix iwag-production test
cd ios
node scripts/check-media.mjs
open ios/App/App.xcodeproj
```

The verify script installs locked dependencies, tests the interface and migration, stages a local app bundle and syncs Capacitor. It builds unsigned Release for iPhone, then Debug for the simulator. The disposable simulator takes guest screenshots under ios/ios/App/build/guest and is removed on exit. Only run the media inventory on the complete checkout. On Windows run npm ci --ignore-scripts in iwag-production and ios, then npm test in each and npm run sync in ios. Xcode runs exclusively on macOS.

The app packages IWAG HTML and scripts locally. It uses SwiftUI for foreground privacy and locking, LocalAuthentication for device-owner verification, device-only Keychain storage, ASWebAuthenticationSession for Google PKCE, native Apple authorization with a nonce, AVQueuePlayer and AVPlayerLooper for audio, MediaPlayer remote commands, and StoreKit 2 for subscriptions. The public web app is still independent. The client never bundles recordings or decides access based on editable account fields. Screen lock is optional and prompted on a cold launch or after 30 seconds in the background. Test interruption and cancellation on a real device.

## Integration prerequisites

1. Confirm Apple membership, explicit identifier com.iwalkamongstgods.app, owner team, Sign in with Apple, In-App Purchase, signing identities and matching profile in the IWAG account. Check uniqueness before final registration. No paid enrollment or legal agreement is implicit. Use separate App Store Server API and Apple sign-in keys. Configure private relay email delivery.
2. Enable the Apple provider with the bundle ID as an allowed client in the appropriate Supabase project. Allow the exact Google callback com.iwalkamongstgods.app://auth/callback and the approved login and reset HTTPS pages. Password recovery uses the existing hosted reset flow. An existing customer should use their original provider. The client never merges records by name or email. A different Apple relay address can create a distinct Supabase identity. Reconcile only after proof of control of both identities. Test existing email, Google and relay address behavior before release.
3. Deploy first in a genuinely isolated test environment. Set IWAG_STAGING_ORIGIN to a dedicated HTTPS subdomain of iwalkamongstgods.com, IWAG_STAGING_REF to a separate Supabase project ref, and IWAG_STAGING_PUBLISHABLE to its public client key together at bundle generation. Never supply privileged keys to the mobile build. Match the staging web app, OAuth redirects, Stripe test configuration, catalogue and storage separately. Production and sandbox transactions cannot be mixed. The app defaults to public production endpoints without these overrides. The branch disables automatic Vercel deployment. No staging project or billable resources are created by the scripts.
4. Review iwag-production/sql/ios-subscriptions.sql with a backup. Validate against an isolated copy of the real schema with no customer rows. Counters are the only new profile update grants. No plan, Stripe or billing grants change. Confirm the authenticated role can update only its own permitted fields, anonymous and authenticated users cannot write or read the store ledger and account deletion cascades from auth.users. The local PGlite test models the minimum required schema.
5. The existing private music bucket and signed Music and Nature routes stay authoritative. The production album has a different order. iPhone sorts Still I Rise locally by title to the brief, retaining server IDs, access levels and signed authorization. Future albums use server ordering. Healing has its own fallback independent of catalogue fetch. Provision a private iwag-wellness-private bucket with no client policies for premium affirmations and Healing. Stage only the 361 matching existing assets under paths relative to Content with correct audio MIME types and range support. Run node scripts/check-media.mjs --remote from ios with server-only staging credentials on a trusted host. It checks paths and sizes without downloading recordings. Legacy static wellness paths and already-public repository history are a separate exposure. Protect the original routes and coordinate compatible web and Android migration before claiming exclusivity. Do not withdraw existing subscriber access or rewrite public history automatically.
6. Review [listing, privacy and store materials](ios/STORE.md). Keep live billing disabled until separately approved.

## Subscription architecture

One Supabase UUID controls access. Existing protected manual grants and verified Stripe ownership retain paid-through behavior. The optional store_subscriptions ledger records a verified provider lineage for that UUID. Apple and Google rows are separated by channel and environment. Google is an extension point only. A future Play server adapter must validate Google purchase tokens and provider notifications, bind an authenticated owner and write through the same privileged interface. No Android changes are included.

Proposed auto-renewable group IWAG Membership has two equivalent access products, com.iwalkamongstgods.app.monthly and com.iwalkamongstgods.app.annual. The existing web cards show $9.99 monthly and $79 annually. Confirm actual territories and price points in App Store Connect. Nothing sets a store price. The paywall reads localized prices from StoreKit. Client and server checks prevent a second purchase when an existing entitlement is known. Cross-provider checkout races cannot be made atomic by StoreKit. Reconcile simultaneous purchases and billing retry cases in staging before launch.

Server-only configuration for the reviewed backend

| Variable | Use |
| --- | --- |
| SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY | Isolated backend database and signing access |
| STRIPE_SECRET_KEY, STRIPE_MONTHLY_PRICE_ID, STRIPE_ANNUAL_PRICE_ID | Existing verified Stripe membership lookup. Use test-mode values in staging |
| IWAG_STORE_ENV | Omit for existing Stripe-only behavior. Sandbox requires a separate environment and database. Production requires explicit release review |
| APPLE_APP_ID, APPLE_ISSUER_ID, APPLE_IAP_KEY_ID, APPLE_IAP_KEY | Numeric App Store ID, issuer and In-App Purchase key details |
| APPLE_ROOTS_DER_BASE64 | JSON array of base64 DER trust anchors obtained and verified from [Apple PKI](https://www.apple.com/certificateauthority/) |
| APPLE_TEAM_ID, APPLE_LOGIN_KEY_ID, APPLE_LOGIN_KEY | Sign in with Apple code exchange and revocation |
| IWAG_DELETE_ENABLED | Explicit true only after deletion tests and backup review |
| IWAG_PURCHASES | Leave unset. A matching environment value enables the offer after independent authorization |

POST /api/ios accepts authenticated status, verify, healing and delete actions. App Store Server Notifications V2 use the same path on each environment's host, with Apple's signedPayload. The Apple library verifies the notification and transaction signatures, bundle, environment, product and account token. The API retrieves current signed subscription state, including renewal info, instead of trusting event arrival order. Replays update a single owner-bound record. Only active and grace rows with a future expiry grant access. Cancellation keeps access until expiry. Revocation, upgrade, refund, retry without grace and expiration remove it. Stripe checkout checks store access as well. StoreKit transactions finish only after server acceptance. Restore and pending purchases retry delivery. Use Apple's test notification and sandbox lifecycle to validate credentials, delivery, environment routing and retries. Monitor failed deliveries and reconcile using Apple notification history. Do not log request bodies, authorization headers, session identifiers or signed playback URLs.

Deletion requires a fresh sign-in on the same session, device authentication, confirmation and an Apple reauthorization when linked. It revokes Apple access where applicable, signs out globally and removes the auth account. It does not cancel external renewals. Review subscription recovery for deleted identities and retention obligations before activation. Never test with paying or personal accounts.

## Signing and installation

With an existing IWAG distribution identity and installed matching App Store profile, use an approved private Mac. Export IWAG_TEAM_ID, IWAG_PROFILE and IWAG_BUILD to the shell. Run bash ios/scripts/archive.sh. It refuses staging exports, verifies the archive signature and profile application identifier and checks the IPA container. Inspect the final exported signature, entitlements, embedded profile, privacy report and distribution validation in Xcode Organizer. Keep artifacts private. No signing material is requested by the public workflow.

When permitted, use Organizer to distribute the verified archive to App Store Connect for TestFlight only. Wait for processing, resolve export compliance and assign approved testers privately. Install TestFlight from Apple, accept the private invitation, then install IWAG. A simulator build or unsigned binary cannot be installed this way. Do not submit a public release before acceptance.

## Rollback

Before deployment, discard the candidate by leaving the feature branch unmerged. For a future deployment, first disable new purchases and remove affected test builds from circulation. Keep verification and notification handling available for existing purchasers. Roll back the client or route to a known compatible backend, preserve signed access and reconcile renewals. Do not drop store records, change Stripe metadata or overwrite media. If no store customers exist, reverting the isolated server deployment and unsetting IWAG_STORE_ENV restores the original Stripe-only behavior. Use audited backups and a reviewed forward repair for schema problems. Deletion of a real account cannot be treated as a reversible test.

## Single owner acceptance checklist

Use only after an integrated signed candidate is available.

- [ ] Verify approved branding, first launch, safe areas, font scaling, VoiceOver, scrolling, hamburger, More, account and all destinations on small and large supported iPhones.
- [ ] Check existing email and Google sign-in, Apple relay, recovery, persistence, logout, lock cancellation, passcode fallback, privacy cover and deletion on a disposable account.
- [ ] Confirm Oracle, daily progress, meditation statistics and journal create, reload, pagination, delete and account isolation.
- [ ] Confirm the ten requested songs in order, first free, other nine locked without access, artwork, seek, previous and next. Test Healing during catalogue outage, affirmations and full 10, 20 and 30 minute Nature sessions.
- [ ] Check background playback with the phone locked, Control Center, Bluetooth, unplug, calls, network interruption, signed URL renewal and timer completion.
- [ ] Verify Stripe paid-through cancellation and cross-platform access, sandbox monthly and annual purchase, pending, restore, renewal, expiry, retry, refund, revocation and duplicate prevention without live charges.
- [ ] Review screenshots, privacy, terms, support, subscription wording, App Review access and TestFlight installation. Record owner acceptance separately from production deployment or release permission.


## Validation record · 29 December 2026

[GitHub Actions run 52554684640](https://github.com/EUStockbytes/iwalkamongstgods-app/actions/runs/52554684640) passed on standard macOS 26 Intel for application commit e06b87cb2b60a3fe74a5d3fbfd78d3a44a0c2ccb. Xcode 26.6 compiled unsigned arm64 iPhone Release and a Debug simulator app. The simulator used a local ad hoc signature and passed codesign verification. This supplies no distribution identity. The runner reported a nonfatal Metal mount message and a Node 20 action deprecation warning. Neither build failed. The runner did not export a device binary.

- 15 of 15 automated tests passed locally and on the Mac. Coverage includes script syntax, app bundle exclusion, authentication cancellation and storage failure, guest navigation and journal rendering, catalogue fallback, ordering, signed playback retry, simulated native countdown events, product and owner checks, malformed Apple signatures and a local PostgreSQL migration with replay, access and fresh-session checks.
- 52 of 52 existing web tests and the web build passed locally with Node 24.13. The web package declares Node 26. The Mac app verification uses Node 26. npm audit reported zero known issues in both updated dependency trees. The Apple server library pulls deprecated jsrsasign transitively. Monitor replacement releases.
- Read-only checks confirmed the current production album and premium split, protected membership grants, RLS, account cascades, Google and email providers, the disabled Apple provider and missing private wellness bucket. No production changes were made. Vercel listed zero deployments for the branch. Local inventory found all 361 expected wellness paths. The original Android worktree remained at c8741f0.
- The guest simulator verified the native plugin registrations, session initialization, hidden journal editor, nature badge, loading completion and seven available screens. Captures are 1320 × 2868 app-content snapshots without iOS system chrome. The Music screen shows the approved artwork and actual album. Guest snapshots do not exercise signed-in interactions or background audio. Review the final screenshot set in App Store Connect before publication.
- The app and web tests are not live purchasing tests. No real or sandbox purchase, real account deletion, authenticated provider round-trip, physical device, signed distribution archive, IPA export or TestFlight submission was attempted. The most recent Apple access check required owner authentication. Team membership, bundle availability, signing assets and store products remain unconfirmed. Staging provisioning, review and authorized deployment are still required. Do not start owner acceptance yet.
