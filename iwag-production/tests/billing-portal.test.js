'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'api', 'create-billing-portal-session.js'), 'utf8');
const packageLoad = (dependencies) => {
  const module = { exports: {} };
  const requireMock = (name) => {
    if (name === 'stripe') return class Stripe { constructor() { return dependencies.stripe; } };
    if (name === '@supabase/supabase-js') return { createClient: () => dependencies.supabase };
    if (name === './_lib/stripe-ownership') return require('../api/_lib/stripe-ownership');
    throw new Error('Unexpected dependency: ' + name);
  };
  vm.runInNewContext(source, {
    module, exports: module.exports, require: requireMock,
    process: { env: { STRIPE_MONTHLY_PRICE_ID: 'price_monthly', STRIPE_ANNUAL_PRICE_ID: 'price_annual', STRIPE_SECRET_KEY: 'test', SUPABASE_URL: 'https://test', SUPABASE_SERVICE_ROLE_KEY: 'test' } },
    console: { error() {} }
  }, { filename: 'create-billing-portal-session.js' });
  return module.exports.createHandler(dependencies);
};

const makeResponse = () => ({
  statusCode: 200, jsonBody: null, headers: {},
  setHeader(name, value) { this.headers[name] = value; return this; },
  status(code) { this.statusCode = code; return this; },
  json(body) { this.jsonBody = body; return this; }
});

function mockEnvironment({ validToken = true, customerOwner = true, customerMetadataUserId, subscriptionOwner = true, subscriptionMetadata = true, subscriptionMetadataUserId, subscriptionStatus = 'active', paidPrice = 'price_monthly', emailConfirmed = true } = {}) {
  const calls = [];
  const profile = { id: 'real-user', stripe_customer_id: 'cus_real', stripe_subscription_id: 'sub_real' };
  const stripe = {
    customers: { async retrieve(id) { calls.push('customer:' + id); return { id, email: customerOwner ? 'member@example.com' : 'other@example.com', metadata: customerMetadataUserId ? { userId: customerMetadataUserId } : {} }; } },
    subscriptions: { async *list({ customer }) {
      calls.push('subscriptions:' + customer);
      yield { id: subscriptionOwner ? 'sub_real' : 'sub_someone_else', metadata: subscriptionMetadata ? { userId: subscriptionMetadataUserId || (subscriptionOwner ? 'real-user' : 'different-user') } : {}, status: subscriptionStatus, items: { data: [{ price: { id: paidPrice } }] } };
    } },
    billingPortal: { sessions: { async create(args) {
      calls.push('portal:' + args.customer);
      assert.equal(args.return_url, 'https://app.iwalkamongstgods.com/#pricing');
      assert.equal(args.configuration, 'bpc_1UhpbEK81Nsrb9bIFgrxzeni');
      return { url: 'https://billing.stripe.com/p/session/secure' };
    } } }
  };
  const supabase = {
    auth: { async getUser(token) {
      calls.push('auth:' + token);
      return { data: { user: validToken && token === 'valid-token' ? { id: 'real-user', email: 'member@example.com', email_confirmed_at: emailConfirmed ? '2026-01-01T00:00:00Z' : null } : null }, error: null };
    } },
    from(table) {
      assert.equal(table, 'profiles');
      return {
        select() { return this; },
        eq(key, value) { assert.equal(key, 'id'); assert.equal(value, 'real-user'); return this; },
        async limit(n) { assert.equal(n, 2); return { data: [profile], error: null }; }
      };
    }
  };
  return { calls, handler: packageLoad({ stripe, supabase }) };
}

test('rejects unauthenticated sessions before looking up customers', async () => {
  const { calls, handler } = mockEnvironment();
  const res = makeResponse();
  await handler({ method: 'POST', headers: {}, body: { customer: 'cus_attacker' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('rejects invalid bearer tokens', async () => {
  const { calls, handler } = mockEnvironment();
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer invalid' } }, res);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(calls, ['auth:invalid']);
});

test('opens Stripe portal only for the authenticated user and stored customer', async () => {
  const { calls, handler } = mockEnvironment();
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token', origin: 'https://evil.example' }, body: { customer: 'cus_attacker', return_url: 'https://evil.example' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.jsonBody.url, 'https://billing.stripe.com/p/session/secure');
  assert.deepEqual(calls, ['auth:valid-token', 'customer:cus_real', 'subscriptions:cus_real', 'portal:cus_real']);
});

test('rejects a subscription belonging to another user without creating a portal', async () => {
  const { calls, handler } = mockEnvironment({ subscriptionOwner: false });
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token' } }, res);
  assert.equal(res.statusCode, 404);
  assert.ok(!calls.some(call => call.startsWith('portal:')));
});

test('accepts a legacy subscription without metadata only after confirmed-email customer ownership', async () => {
  const { calls, handler } = mockEnvironment({ subscriptionMetadata: false });
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token' } }, res);
  assert.equal(res.statusCode, 200);
  assert.ok(calls.includes('portal:cus_real'));
});

test('rejects explicit customer metadata conflict even when confirmed email matches', async () => {
  const { calls, handler } = mockEnvironment({ customerMetadataUserId: 'different-user' });
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token' } }, res);
  assert.equal(res.statusCode, 404);
  assert.ok(!calls.some(call => call.startsWith('subscriptions:')));
  assert.ok(!calls.some(call => call.startsWith('portal:')));
});

test('rejects explicit subscription metadata conflict even for the stored paid-through subscription', async () => {
  const { calls, handler } = mockEnvironment({ subscriptionMetadataUserId: 'different-user' });
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token' } }, res);
  assert.equal(res.statusCode, 404);
  assert.ok(!calls.some(call => call.startsWith('portal:')));
});

test('does not use email fallback until Supabase Auth confirms the email', async () => {
  const { calls, handler } = mockEnvironment({ subscriptionMetadata: false, emailConfirmed: false });
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token' } }, res);
  assert.equal(res.statusCode, 404);
  assert.ok(!calls.some(call => call.startsWith('portal:')));
});

test('rejects attacker-written Stripe profile IDs when the customer ownership does not match', async () => {
  const { calls, handler } = mockEnvironment({ customerOwner: false });
  const res = makeResponse();
  await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token' } }, res);
  assert.equal(res.statusCode, 404);
  assert.ok(!calls.some(call => call.startsWith('subscriptions:')));
  assert.ok(!calls.some(call => call.startsWith('portal:')));
});

test('rejects expired subscriptions and non-IWAG price IDs', async () => {
  for (const options of [{ subscriptionStatus: 'canceled' }, { paidPrice: 'price_other' }]) {
    const { calls, handler } = mockEnvironment(options);
    const res = makeResponse();
    await handler({ method: 'POST', headers: { authorization: 'Bearer valid-token' } }, res);
    assert.equal(res.statusCode, 404);
    assert.ok(!calls.some(call => call.startsWith('portal:')));
  }
});

test('only POST is permitted', async () => {
  const { calls, handler } = mockEnvironment();
  const res = makeResponse();
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, 'POST');
  assert.equal(calls.length, 0);
});

test('front end and Vercel route expose the subscriber cancellation flow', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  assert.ok(html.includes('id="navManageMembership"'));
  assert.ok(html.includes('id="memberBillingControls"'));
  assert.ok(html.includes('async function openBillingPortal()'));
  assert.ok(html.includes("'/api/create-billing-portal-session'"));
  assert.ok(config.routes.some(r => r.src === '/api/create-billing-portal-session' && r.dest === '/api/create-billing-portal-session.js'));
});

test('readable cancellation terms specify future renewals and legal refund exceptions', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /Cancel future renewals anytime/);
  assert.match(html, /Statutory consumer rights remain unaffected/);
});
