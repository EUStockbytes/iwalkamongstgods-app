const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
  assessAdminEntitlement,
  assessSubscription,
  issuePlaybackToken,
  normalizeMedia,
  subscriptionMatchesStoredProfile,
  subscriptionMatchesUser,
  verifiedEntitlement,
  verifiedUserEmail,
  verifyPlaybackToken
} = require('../api/_lib/nature-entitlement');
const { parseRange } = require('../api/nature-audio');
const natureAudioHandler = require('../api/nature-audio');
const natureAccessHandler = require('../api/nature-access');

const NOW = 2_000_000_000;
const PRICE_IDS = { monthly: 'price_monthly', annual: 'price_annual' };

function subscription(overrides = {}) {
  return {
    id: 'sub_test',
    status: 'active',
    cancel_at_period_end: false,
    items: {
      data: [{ price: { id: 'price_monthly' }, current_period_end: NOW + 3600 }]
    },
    ...overrides
  };
}

function mockResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

test('only known premium Nature Sounds paths normalize', () => {
  assert.equal(normalizeMedia('/Content/nature/gentle-rain/gentle-rain-01.mp3'), 'gentle-rain/gentle-rain-01.mp3');
  assert.equal(normalizeMedia('/Content/nature/ocean-waves/ocean-waves-01.mp3'), null);
  assert.equal(normalizeMedia('../../secret'), null);
});

test('active Divine and Annual subscriptions with paid time remaining are entitled', () => {
  assert.equal(assessSubscription(subscription(), PRICE_IDS, NOW).plan, 'divine');
  const annual = subscription({
    items: { data: [{ price: { id: 'price_annual' }, current_period_end: NOW + 3600 }] }
  });
  assert.equal(assessSubscription(annual, PRICE_IDS, NOW).plan, 'annual');
});

test('protected admin-granted Annual entitlement unlocks Nature Sounds', async () => {
  const user = {
    id: 'admin-owner',
    app_metadata: {
      iwag_manual_entitlement: {
        status: 'active',
        plan: 'annual',
        nature_access: true,
        expires_at: null
      }
    }
  };
  const expected = {
    plan: 'annual',
    periodEnd: null,
    subscriptionId: 'admin-grant'
  };
  assert.deepEqual(assessAdminEntitlement(user, NOW), expected);
  assert.deepEqual(await verifiedEntitlement({
    stripe: null,
    supabase: null,
    user,
    priceIds: PRICE_IDS,
    nowSeconds: NOW
  }), expected);
  const token = issuePlaybackToken({
    userId: user.id,
    media: 'gentle-rain/gentle-rain-01.mp3',
    durationMinutes: 10,
    periodEnd: expected.periodEnd,
    secret: 'test-secret',
    nowSeconds: NOW
  });
  assert.ok(verifyPlaybackToken({
    token,
    media: 'gentle-rain/gentle-rain-01.mp3',
    secret: 'test-secret',
    nowSeconds: NOW
  }));
});

test('cancellation at period end retains access until the paid-through time', () => {
  const cancelling = subscription({ cancel_at_period_end: true });
  assert.ok(assessSubscription(cancelling, PRICE_IDS, NOW));
  assert.equal(assessSubscription(cancelling, PRICE_IDS, NOW + 3601), null);
});

test('free, trialing, expired, past-due, unpaid and canceled states are denied', () => {
  for (const status of ['trialing', 'past_due', 'unpaid', 'paused', 'canceled', 'incomplete', 'incomplete_expired']) {
    assert.equal(assessSubscription(subscription({ status }), PRICE_IDS, NOW), null, status);
  }
  assert.equal(assessSubscription(subscription({
    items: { data: [{ price: { id: 'price_monthly' }, current_period_end: NOW - 1 }] }
  }), PRICE_IDS, NOW), null);
  assert.equal(assessSubscription(subscription({
    items: { data: [{ price: { id: 'price_free' }, current_period_end: NOW + 3600 }] }
  }), PRICE_IDS, NOW), null);
});

test('stored Stripe IDs cannot grant another user access', () => {
  const candidate = subscription({
    customer: 'cus_other',
    metadata: { userId: 'user-other', email: 'other@example.com' }
  });
  assert.equal(subscriptionMatchesUser(candidate, 'user-1', 'one@example.com', new Set()), false);
  assert.equal(subscriptionMatchesUser(
    { ...candidate, metadata: { userId: 'user-1' } },
    'user-1',
    'one@example.com',
    new Set()
  ), false);
  assert.equal(subscriptionMatchesUser(
    { ...candidate, metadata: { userId: 'user-1' } },
    'user-1',
    'one@example.com',
    new Set(['cus_other'])
  ), true);
  assert.equal(subscriptionMatchesUser(candidate, 'user-1', 'one@example.com', new Set(['cus_other'])), false);
  assert.equal(subscriptionMatchesStoredProfile(candidate, {
    id: 'user-1',
    stripe_customer_id: 'cus_other',
    stripe_subscription_id: 'sub_test'
  }), false);
});

test('email ownership is accepted only after Supabase confirms the address', () => {
  assert.equal(verifiedUserEmail({ email: 'Member@Example.com', email_confirmed_at: '2026-01-01T00:00:00Z' }), 'member@example.com');
  assert.equal(verifiedUserEmail({ email: 'member@example.com', email_confirmed_at: null }), null);
  assert.equal(verifiedUserEmail({ email: '   ', email_confirmed_at: '2026-01-01T00:00:00Z' }), null);
});

test('legacy subscriptions without userId metadata remain eligible through confirmed customer email', async () => {
  const profile = { id: 'legacy-user', stripe_customer_id: 'cus_legacy', stripe_subscription_id: 'sub_legacy' };
  const legacySubscription = subscription({ id: 'sub_legacy', customer: 'cus_legacy', metadata: {} });
  const supabase = { from() { return { select() { return this; }, eq() { return this; }, limit: async () => ({ data: [profile], error: null }) }; } };
  const stripe = {
    customers: {
      list: async function* () { yield { id: 'cus_legacy', email: 'legacy@example.com', metadata: {} }; },
      retrieve: async () => ({ id: 'cus_legacy', email: 'legacy@example.com', metadata: {} })
    },
    subscriptions: {
      retrieve: async () => legacySubscription,
      list: async function* () { yield legacySubscription; }
    }
  };
  const entitlement = await verifiedEntitlement({
    stripe,
    supabase,
    user: { id: 'legacy-user', email: 'legacy@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
    priceIds: PRICE_IDS,
    nowSeconds: NOW
  });
  assert.equal(entitlement?.subscriptionId, 'sub_legacy');
});

test('explicit customer or subscription ownership conflicts override matching email', async () => {
  const profile = { id: 'real-user', stripe_customer_id: 'cus_real', stripe_subscription_id: 'sub_real' };
  const supabase = { from() { return { select() { return this; }, eq() { return this; }, limit: async () => ({ data: [profile], error: null }) }; } };
  const run = async ({ customerMetadata = {}, subscriptionMetadata = {} }) => verifiedEntitlement({
    stripe: {
      customers: {
        list: async function* () { yield { id: 'cus_real', email: 'member@example.com', metadata: customerMetadata }; },
        retrieve: async () => ({ id: 'cus_real', email: 'member@example.com', metadata: customerMetadata })
      },
      subscriptions: {
        retrieve: async () => subscription({ id: 'sub_real', customer: 'cus_real', metadata: subscriptionMetadata }),
        list: async function* () { yield subscription({ id: 'sub_real', customer: 'cus_real', metadata: subscriptionMetadata }); }
      }
    },
    supabase,
    user: { id: 'real-user', email: 'member@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
    priceIds: PRICE_IDS,
    nowSeconds: NOW
  });

  assert.equal(await run({ customerMetadata: { userId: 'different-user' } }), null);
  assert.equal(await run({ customerMetadata: { userId: 'real-user' }, subscriptionMetadata: { userId: 'different-user' } }), null);
  assert.equal((await run({ customerMetadata: { userId: 'real-user' }, subscriptionMetadata: { userId: 'real-user' } }))?.subscriptionId, 'sub_real');
  assert.equal((await run({}))?.subscriptionId, 'sub_real');
});

test('metadata-absent entitlement does not fall back to an unconfirmed email', async () => {
  const profile = { id: 'real-user', stripe_customer_id: 'cus_real', stripe_subscription_id: 'sub_real' };
  const legacySubscription = subscription({ id: 'sub_real', customer: 'cus_real', metadata: {} });
  const entitlement = await verifiedEntitlement({
    stripe: {
      customers: {
        list: async function* () { yield { id: 'cus_real', email: 'member@example.com', metadata: {} }; },
        retrieve: async () => ({ id: 'cus_real', email: 'member@example.com', metadata: {} })
      },
      subscriptions: {
        retrieve: async () => legacySubscription,
        list: async function* () { yield legacySubscription; }
      }
    },
    supabase: { from() { return { select() { return this; }, eq() { return this; }, limit: async () => ({ data: [profile], error: null }) }; } },
    user: { id: 'real-user', email: 'member@example.com', email_confirmed_at: null },
    priceIds: PRICE_IDS,
    nowSeconds: NOW
  });
  assert.equal(entitlement, null);
});

test('production-shaped Annual profile resolves through its verified Stripe pair', async () => {
  const productionProfile = {
    id: '040fe874-8bfd-46f2-9433-e1e7a52ce8a3',
    email: 'eustockbytes@gmail.com',
    plan: 'annual',
    stripe_customer_id: 'cus_production_annual',
    stripe_subscription_id: 'sub_production_annual',
    subscription_status: 'active',
    subscription_current_period_end: null
  };
  const annualSubscription = subscription({
    id: 'sub_production_annual',
    customer: 'cus_production_annual',
    metadata: { userId: '040fe874-8bfd-46f2-9433-e1e7a52ce8a3' },
    items: {
      data: [{ price: { id: 'price_annual' }, current_period_end: NOW + 86400 }]
    }
  });
  const supabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        limit: async () => ({ data: [productionProfile], error: null })
      };
    }
  };
  const stripe = {
    customers: {
      list: async function* () {},
      retrieve: async () => ({ id: 'cus_production_annual', email: null, metadata: { userId: productionProfile.id } })
    },
    subscriptions: {
      retrieve: async () => annualSubscription,
      list: async function* () {}
    }
  };

  assert.equal(subscriptionMatchesStoredProfile(annualSubscription, productionProfile), true);
  assert.equal(subscriptionMatchesStoredProfile(
    { ...annualSubscription, customer: 'cus_someone_else' },
    productionProfile
  ), false);
  assert.equal(subscriptionMatchesStoredProfile(
    { ...annualSubscription, id: 'sub_someone_else' },
    productionProfile
  ), false);
  const entitlement = await verifiedEntitlement({
    stripe,
    supabase,
    user: {
      id: productionProfile.id,
      email: productionProfile.email,
      email_confirmed_at: '2026-01-01T00:00:00Z'
    },
    priceIds: PRICE_IDS,
    nowSeconds: NOW
  });
  assert.deepEqual(entitlement, {
    plan: 'annual',
    periodEnd: NOW + 86400,
    subscriptionId: 'sub_production_annual'
  });
});

test('playback tokens are track-bound, expire, and reject tampering', () => {
  const token = issuePlaybackToken({
    userId: 'user-1',
    media: 'gentle-rain/gentle-rain-01.mp3',
    durationMinutes: 30,
    periodEnd: NOW + 3600,
    secret: 'test-secret',
    nowSeconds: NOW
  });
  assert.ok(verifyPlaybackToken({
    token,
    media: 'gentle-rain/gentle-rain-01.mp3',
    secret: 'test-secret',
    nowSeconds: NOW
  }));
  assert.equal(verifyPlaybackToken({
    token,
    media: 'waterfall/waterfall-01.mp3',
    secret: 'test-secret',
    nowSeconds: NOW
  }), null);
  assert.equal(verifyPlaybackToken({
    token: `${token}x`,
    media: 'gentle-rain/gentle-rain-01.mp3',
    secret: 'test-secret',
    nowSeconds: NOW
  }), null);
  assert.equal(verifyPlaybackToken({
    token,
    media: 'gentle-rain/gentle-rain-01.mp3',
    secret: 'test-secret',
    nowSeconds: NOW + 3601
  }), null);
});

test('audio ranges stay below the Vercel response limit', () => {
  assert.deepEqual(parseRange('bytes=0-', 10_000_000), { start: 0, end: 4_194_303 });
  assert.deepEqual(parseRange('bytes=5000000-9999999', 10_000_000), { start: 5_000_000, end: 9_194_303 });
  assert.equal(parseRange('bytes=10000000-', 10_000_000), null);
});

test('protected Nature loader reconstructs all byte ranges and validates integrity', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const begin = html.indexOf('let natureObjectUrl = null;');
  const end = html.indexOf('function setNatureDuration(', begin);
  assert.ok(begin > 0 && end > begin, 'loader source must exist');
  const loaderSource = html.slice(begin, end);
  const total = (4 * 1024 * 1024 * 2) + 137;
  const steps = [];
  let recording = null;
  const fakeFetch = async (_url, opts) => {
    if (opts.method === 'HEAD') {
      return { ok: true, headers: { get: () => `bytes 0-4194303/${total}` } };
    }
    const match = /^bytes=([0-9]+)-([0-9]+)$/.exec(opts.headers.Range);
    assert.ok(match);
    const start = Number(match[1]);
    const end = Number(match[2]);
    steps.push([start, end]);
    const data = new Uint8Array(end - start + 1);
    data.fill(steps.length);
    return {
      status: 206,
      headers: { get: () => `bytes ${start}-${end}/${total}` },
      arrayBuffer: async () => data.buffer
    };
  };
  const context = vm.createContext({
    fetch: fakeFetch,
    Blob,
    URL: { createObjectURL(blob) { recording = blob; return 'blob:mock'; } }
  });
  vm.runInContext(loaderSource, context);
  const loader = vm.runInContext('loadProtectedNatureAudio', context);
  assert.equal(await loader('https://example.test/protected', () => true), 'blob:mock');
  assert.equal(recording.size, total);
  assert.equal(recording.type, 'audio/mpeg');
  assert.deepEqual(steps, [
    [0, 4194303], [4194304, 8388607], [8388608, total - 1]
  ]);
  const bytes = new Uint8Array(await recording.arrayBuffer());
  assert.equal(bytes[0], 1);
  assert.equal(bytes[4194303], 1);
  assert.equal(bytes[4194304], 2);
  assert.equal(bytes[8388607], 2);
  assert.equal(bytes[8388608], 3);
  assert.equal(bytes[total - 1], 3);
});

test('premium player assembles protected range responses into one complete recording', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /async function loadProtectedNatureAudio\(url, isCurrent\)/);
  assert.match(html, /response\.status !== 206/);
  assert.match(html, /response\.headers\.get\('Content-Range'\) !== expectedRange/);
  assert.match(html, /new Blob\(parts, \{ type: 'audio\/mpeg' \}\)/);
  assert.match(html, /URL\.createObjectURL/);
  assert.match(html, /URL\.revokeObjectURL/);
  assert.match(html, /playbackSrc = await loadProtectedNatureAudio/);
});

test('sequential media chunks cover the entire Gentle Rain file without repeating bytes', () => {
  const size = 16_979_712; // observed production Content-Range total
  const chunkSize = 4 * 1024 * 1024;
  let start = 0;
  let count = 0;
  while (start < size) {
    const chunk = parseRange(`bytes=${start}-`, size);
    assert.ok(chunk, `expected range at ${start}`);
    assert.equal(chunk.start, start, 'next response must start where previous ended');
    assert.equal(chunk.end, Math.min(size - 1, start + chunkSize - 1));
    start = chunk.end + 1;
    count++;
  }
  assert.equal(start, size);
  assert.equal(count, 5);
  assert.deepEqual(parseRange('bytes=4194304-', size), { start: 4194304, end: 8388607 });
});

test('logged-out API and direct premium media requests fail closed', async () => {
  const accessResponse = mockResponse();
  await natureAccessHandler({ method: 'GET', headers: {} }, accessResponse);
  assert.equal(accessResponse.statusCode, 401);
  assert.match(accessResponse.headers['cache-control'], /no-store/);

  const mediaResponse = mockResponse();
  natureAudioHandler({
    method: 'GET',
    headers: { range: 'bytes=0-1023' },
    query: { media: 'gentle-rain/gentle-rain-01.mp3' }
  }, mediaResponse);
  assert.equal(mediaResponse.statusCode, 401);
  assert.match(mediaResponse.headers['cache-control'], /no-store/);
});

test('catalog markup exposes one free card and locks all nine premium cards', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.equal((html.match(/data-nature-free="true"/g) || []).length, 1);
  assert.equal((html.match(/data-nature-premium="true"/g) || []).length, 9);
  assert.match(html, /id="nature-ocean-waves" data-nature-free="true"/);

  const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, source] of inlineScripts) new vm.Script(source);
});

test('routine entitlement refresh does not interrupt protected audio', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /natureAccessState !== 'entitled' && natureAccessState !== 'checking'\) stopPremiumNaturePlayback\(\)/);
  assert.match(html, /natureAccessState = response\.ok && result\.entitled \? 'entitled' : 'not-entitled'/);
});

test('routing and service worker protect every premium folder but not Ocean Waves', () => {
  const root = path.resolve(__dirname, '..');
  const vercel = fs.readFileSync(path.join(root, 'vercel.json'), 'utf8');
  const vercelConfig = JSON.parse(vercel);
  const worker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const folders = [
    'gentle-rain', 'mountain-river', 'forest-birds', 'wind-through-trees',
    'gentle-thunderstorm', 'fireplace-rain', 'meadow-breeze', 'waterfall',
    'summer-night-forest'
  ];
  for (const folder of folders) {
    assert.ok(vercel.includes(folder), `Vercel route missing ${folder}`);
    assert.ok(worker.includes(`/Content/nature/${folder}/`), `service worker rule missing ${folder}`);
  }
  const protectedRoute = vercelConfig.routes[0].src;
  assert.equal(protectedRoute.includes('ocean-waves'), false);
  const staticBuilds = vercelConfig.builds
    .filter(build => build.use === '@vercel/static')
    .map(build => build.src);
  assert.equal(staticBuilds.includes('Content/**'), false);
  assert.ok(staticBuilds.includes('Content/nature/ocean-waves/**'));
  for (const folder of folders) {
    assert.equal(
      staticBuilds.some(source => source.startsWith(`Content/nature/${folder}/`)),
      false,
      `premium folder must not be emitted as a static asset: ${folder}`
    );
  }
  assert.match(worker, /url\.pathname\.startsWith\('\/api\/nature-'\)/);
});
