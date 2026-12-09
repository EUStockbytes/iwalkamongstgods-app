'use strict';

const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const {
  customerMatchesUser,
  ownershipState,
  subscriptionMatchesUser
} = require('./_lib/stripe-ownership');

const PORTAL_CONFIG_ID = 'bpc_1UhpbEK81Nsrb9bIFgrxzeni';
const RETURN_URL = 'https://app.iwalkamongstgods.com/#pricing';

function errorMessage(error) {
  console.error('IWAG billing portal session failed:', error?.code || error?.name || 'server_error');
}

function verifiedUserEmail(user) {
  return user?.email_confirmed_at && typeof user.email === 'string' && user.email.trim()
    ? user.email.trim().toLowerCase()
    : null;
}

function createHandler({ stripe, supabase }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    res.setHeader('Cache-Control', 'no-store');
    try {
      const auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!token) return res.status(401).json({ error: 'Sign in to manage your membership.' });

      const { data: { user }, error: authError } = await supabase.auth.getUser(token);
      if (authError || !user?.id) return res.status(401).json({ error: 'Session expired. Sign in again.' });

      const { data: profiles, error: profileError } = await supabase
        .from('profiles')
        .select('id,stripe_customer_id,stripe_subscription_id')
        .eq('id', user.id)
        .limit(2);
      if (profileError) throw profileError;
      if (!profiles || profiles.length !== 1) return res.status(404).json({ error: 'IWAG account not found.' });
      const profile = profiles[0];
      if (!profile.stripe_customer_id) return res.status(404).json({ error: 'No paid membership on this account.' });

      // The Stripe customer is selected exclusively from the authenticated user's
      // trusted server-side profile, never from request parameters or email input.
      const customer = await stripe.customers.retrieve(profile.stripe_customer_id);
      if (!customer || customer.deleted || customer.id !== profile.stripe_customer_id) {
        return res.status(404).json({ error: 'Billing customer not found.' });
      }
      const userEmail = verifiedUserEmail(user);
      const customerOwnedByUser = customerMatchesUser(customer, user.id, userEmail);
      if (!customerOwnedByUser) {
        return res.status(404).json({ error: 'Billing customer not found.' });
      }

      const expectedPrices = [process.env.STRIPE_MONTHLY_PRICE_ID, process.env.STRIPE_ANNUAL_PRICE_ID]
        .filter(value => typeof value === 'string' && value.startsWith('price_'));
      if (expectedPrices.length !== 2) throw new Error('Stripe subscription price configuration incomplete');

      let eligible = false;
      for await (const subscription of stripe.subscriptions.list({
        customer: customer.id,
        status: 'all',
        limit: 100
      })) {
        if ((subscription.status !== 'active' && subscription.status !== 'trialing') ||
            !subscription.items?.data?.some(item => expectedPrices.includes(item.price?.id))) continue;
        // Explicit checkout identity is preferred. The stored subscription is
        // accepted for legacy records only after customer ownership was proved
        // by immutable metadata or the confirmed Supabase Auth email.
        const subscriptionOwnership = ownershipState(subscription, user.id);
        if (subscriptionOwnership === 'conflict') {
          return res.status(404).json({ error: 'No active IWAG subscription was found for this account.' });
        }
        if (subscriptionMatchesUser(subscription, customer, user.id, userEmail) &&
            (subscriptionOwnership === 'match' || subscription.id === profile.stripe_subscription_id)) {
          eligible = true;
          break;
        }
      }
      if (!eligible) {
        return res.status(404).json({
          error: 'No active IWAG subscription was found. If your subscription has ended, no further payments are scheduled.'
        });
      }

      const session = await stripe.billingPortal.sessions.create({
        customer: customer.id,
        configuration: PORTAL_CONFIG_ID,
        return_url: RETURN_URL
      });
      if (!session.url || !session.url.startsWith('https://billing.stripe.com/')) {
        throw new Error('Stripe did not return a valid billing portal URL');
      }
      return res.status(200).json({ url: session.url });
    } catch (error) {
      errorMessage(error);
      return res.status(500).json({ error: 'Unable to open billing management. Please contact IWAG support.' });
    }
  };
}

module.exports = createHandler({
  stripe: new Stripe(process.env.STRIPE_SECRET_KEY),
  supabase: createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
});
module.exports.createHandler = createHandler;
