const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const api = name => fs.readFileSync(path.join(__dirname, '..', 'api', name), 'utf8');

test('checkout rejects mutable profile identity as proof of Stripe customer ownership', () => {
  const source = api('create-checkout-session.js');
  assert.match(source, /const email = verifiedUserEmail\(user\)/);
  assert.match(source, /customer\.metadata\?\.userId === userId \|\| sameEmail\(customer\.email, email\)/);
  assert.doesNotMatch(source, /const email = profile\.email \|\| user\.email/);
});

test('billing portal verifies the Stripe customer before trusting a stored subscription ID', () => {
  const source = api('create-billing-portal-session.js');
  assert.match(source, /customerOwnedByUser/);
  assert.match(source, /sameEmail\(customer\.email, verifiedUserEmail\(user\)\)/);
  assert.match(source, /customerOwnedByUser && subscription\.id === profile\.stripe_subscription_id/);
});

test('webhook legacy fallback verifies confirmed Auth email and never resolves by mutable Stripe profile ID', () => {
  const source = api('stripe-webhook.js');
  assert.match(source, /supabase\.auth\.admin\.getUserById\(profile\.id\)/);
  assert.match(source, /authUser\?\.email_confirmed_at/);
  assert.doesNotMatch(source, /findExactlyOneProfile\('stripe_customer_id', customerId\)/);
  assert.doesNotMatch(source, /customerIds\.add\(profile\.stripe_customer_id\)/);
});
