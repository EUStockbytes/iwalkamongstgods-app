'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

process.env.STRIPE_MONTHLY_PRICE_ID = 'price_monthly';
process.env.STRIPE_ANNUAL_PRICE_ID = 'price_annual';

const { createHandler: createCheckoutHandler } = require('../api/create-checkout-session');
const { resolveConsistentOwnerId } = require('../api/_lib/stripe-ownership');

const USER_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_ID = '20000000-0000-4000-8000-000000000002';

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function checkoutEnvironment({ customerMetadata = {}, subscriptionMetadata, confirmed = true } = {}) {
  const calls = [];
  const customer = { id: 'cus_stored', email: 'member@example.com', metadata: customerMetadata };
  const profile = { id: USER_ID, email: 'editable@example.com', stripe_customer_id: 'cus_stored', stripe_subscription_id: 'sub_stored' };
  const stripe = {
    customers: {
      async retrieve(id) { calls.push(`retrieve:${id}`); return customer; },
      async *list() { calls.push('list-customers'); yield customer; }
    },
    subscriptions: {
      async *list() {
        calls.push('list-subscriptions');
        if (subscriptionMetadata !== undefined) {
          yield { id: 'sub_stored', customer: customer.id, status: 'active', metadata: subscriptionMetadata };
        }
      }
    },
    checkout: { sessions: { async create(options) { calls.push('create-checkout'); return { url: 'https://checkout.stripe.test/session', options }; } } }
  };
  const supabase = {
    auth: { async getUser() {
      return { data: { user: { id: USER_ID, email: 'member@example.com', email_confirmed_at: confirmed ? '2026-01-01T00:00:00Z' : null } }, error: null };
    } },
    from() {
      return { select() { return this; }, eq() { return this; }, limit: async () => ({ data: [profile], error: null }) };
    }
  };
  return { calls, handler: createCheckoutHandler({ stripe, supabase }) };
}

async function runCheckout(options) {
  const environment = checkoutEnvironment(options);
  const res = response();
  await environment.handler({
    method: 'POST',
    headers: { authorization: 'Bearer token', origin: 'https://app.iwalkamongstgods.com' },
    body: { plan: 'monthly' }
  }, res);
  return { ...environment, res };
}

test('checkout accepts matching customer metadata and metadata-absent confirmed-email legacy ownership', async () => {
  for (const customerMetadata of [{ userId: USER_ID }, {}]) {
    const { calls, res } = await runCheckout({ customerMetadata });
    assert.equal(res.statusCode, 200);
    assert.ok(calls.includes('create-checkout'));
  }
});

test('checkout rejects explicit customer conflict even when email matches and the ID came from the mutable profile', async () => {
  const { calls, res } = await runCheckout({ customerMetadata: { userId: OTHER_ID } });
  assert.equal(res.statusCode, 403);
  assert.ok(!calls.includes('create-checkout'));
});

test('checkout rejects conflicting subscription metadata instead of creating a duplicate subscription', async () => {
  const { calls, res } = await runCheckout({
    customerMetadata: { userId: USER_ID },
    subscriptionMetadata: { userId: OTHER_ID }
  });
  assert.equal(res.statusCode, 403);
  assert.ok(!calls.includes('create-checkout'));
});

test('checkout email fallback requires a confirmed Supabase Auth email', async () => {
  const { calls, res } = await runCheckout({ customerMetadata: {}, confirmed: false });
  assert.equal(res.statusCode, 400);
  assert.ok(!calls.includes('create-checkout'));
});

test('conflicting explicit checkout-session and subscription identities are rejected', () => {
  assert.throws(() => resolveConsistentOwnerId(USER_ID, OTHER_ID), /ownership/i);
  assert.equal(resolveConsistentOwnerId(USER_ID, USER_ID), USER_ID);
});

function loadWebhook(dependencies) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'api', 'stripe-webhook.js'), 'utf8');
  const module = { exports: {} };
  const requireMock = name => {
    if (name === 'stripe') return class Stripe { constructor() { return dependencies.stripe; } };
    if (name === '@supabase/supabase-js') return { createClient: () => dependencies.supabase };
    if (name === 'micro') return { buffer: async () => Buffer.from('') };
    if (name === './_lib/stripe-ownership') return require('../api/_lib/stripe-ownership');
    throw new Error(`Unexpected dependency: ${name}`);
  };
  vm.runInNewContext(source, {
    module, exports: module.exports, require: requireMock, Buffer,
    process: { env: {
      STRIPE_SECRET_KEY: 'test', STRIPE_WEBHOOK_SECRET: 'test',
      STRIPE_MONTHLY_PRICE_ID: 'price_monthly', STRIPE_ANNUAL_PRICE_ID: 'price_annual',
      SUPABASE_URL: 'https://test', SUPABASE_SERVICE_ROLE_KEY: 'test'
    } },
    console: { log() {}, error() {} }
  }, { filename: 'stripe-webhook.js' });
  return module.exports._test;
}

function webhookEnvironment({ customerMetadata = { userId: USER_ID }, subscriptionMetadata = { userId: USER_ID }, confirmed = true, listedCustomers = [] } = {}) {
  const profile = {
    id: USER_ID, email: 'editable-profile-email@example.com', plan: 'free',
    stripe_customer_id: 'cus_mutable', stripe_subscription_id: 'sub_mutable',
    subscription_status: 'inactive', subscription_current_period_end: null
  };
  const authUser = { id: USER_ID, email: 'member@example.com', email_confirmed_at: confirmed ? '2026-01-01T00:00:00Z' : null };
  const updates = [];
  const listedFor = [];
  const eventCustomer = { id: 'cus_event', email: 'member@example.com', metadata: customerMetadata };
  const eventSubscription = {
    id: 'sub_event', customer: eventCustomer.id, status: 'active', created: 100,
    current_period_end: 2_100_000_000, metadata: subscriptionMetadata,
    items: { data: [{ price: { id: 'price_monthly' } }] }
  };
  const supabase = {
    auth: { admin: {
      async getUserById(id) { return { data: { user: id === USER_ID ? authUser : null }, error: null }; },
      async listUsers() { return { data: { users: [authUser] }, error: null }; }
    } },
    from(table) {
      assert.equal(table, 'profiles');
      let mode = 'select';
      let filterValue;
      let updateValues;
      const query = {
        select() {
          if (mode === 'update') {
            if (filterValue === profile.id) {
              Object.assign(profile, updateValues);
              updates.push({ ...updateValues });
              return Promise.resolve({ data: [{ id: profile.id }], error: null });
            }
            return Promise.resolve({ data: [], error: null });
          }
          return query;
        },
        eq(column, value) { assert.equal(column, 'id'); filterValue = value; return query; },
        async limit() { return { data: filterValue === profile.id ? [profile] : [], error: null }; },
        update(values) { mode = 'update'; updateValues = values; return query; }
      };
      return query;
    }
  };
  const stripe = {
    customers: {
      async retrieve() { return eventCustomer; },
      async *list() { for (const customer of listedCustomers) yield customer; }
    },
    subscriptions: {
      async *list({ customer }) { listedFor.push(customer); if (customer === eventCustomer.id) yield eventSubscription; }
    },
    webhooks: { constructEvent() { throw new Error('not used'); } }
  };
  return { eventSubscription, listedFor, profile, stripe, supabase, updates };
}

test('webhook reconciles matching customer and subscription metadata', async () => {
  const environment = webhookEnvironment();
  const api = loadWebhook(environment);
  await api.reconcileProfileFromSubscription(environment.eventSubscription);
  assert.equal(environment.updates.length, 1);
  assert.equal(environment.profile.stripe_customer_id, 'cus_event');
  assert.equal(environment.profile.stripe_subscription_id, 'sub_event');
  assert.equal(environment.profile.subscription_status, 'active');
});

test('webhook rejects conflicting customer and subscription ownership without updating a profile', async () => {
  const environment = webhookEnvironment({ customerMetadata: { userId: OTHER_ID }, subscriptionMetadata: { userId: USER_ID } });
  const api = loadWebhook(environment);
  await assert.rejects(api.reconcileProfileFromSubscription(environment.eventSubscription), /ownership/i);
  assert.equal(environment.updates.length, 0);
});

test('webhook legacy resolution uses confirmed Auth identity rather than editable profile email', async () => {
  const environment = webhookEnvironment({ customerMetadata: {}, subscriptionMetadata: {} });
  const api = loadWebhook(environment);
  await api.reconcileProfileFromSubscription(environment.eventSubscription);
  assert.equal(environment.updates.length, 1);
  assert.equal(environment.profile.email, 'editable-profile-email@example.com');
  assert.equal(environment.profile.stripe_customer_id, 'cus_event');
});

test('webhook legacy resolution denies unconfirmed email', async () => {
  const environment = webhookEnvironment({ customerMetadata: {}, subscriptionMetadata: {}, confirmed: false });
  const api = loadWebhook(environment);
  await assert.rejects(api.reconcileProfileFromSubscription(environment.eventSubscription), /confirmed Supabase Auth identity/i);
  assert.equal(environment.updates.length, 0);
});

test('webhook customer collection excludes matching-email customers with another explicit userId', async () => {
  const environment = webhookEnvironment({
    listedCustomers: [
      { id: 'cus_owned_legacy', email: 'member@example.com', metadata: {} },
      { id: 'cus_other', email: 'member@example.com', metadata: { userId: OTHER_ID } }
    ]
  });
  const api = loadWebhook(environment);
  await api.reconcileProfileFromSubscription(environment.eventSubscription);
  assert.ok(environment.listedFor.includes('cus_event'));
  assert.ok(environment.listedFor.includes('cus_owned_legacy'));
  assert.ok(!environment.listedFor.includes('cus_other'));
});
