const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { buffer } = require('micro');
const {
  StripeOwnershipConflictError,
  customerMatchesUser,
  explicitOwnerId,
  ownershipState,
  resolveConsistentOwnerId,
  sameEmail
} = require('./_lib/stripe-ownership');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const PROFILE_FIELDS = 'id,email,plan,stripe_customer_id,stripe_subscription_id,subscription_status,subscription_current_period_end';
const ENTITLED_STATUSES = new Set(['active', 'trialing']);

function isUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function planFromSubscription(subscription) {
  if (!ENTITLED_STATUSES.has(subscription.status)) return null;

  const priceId = subscription.items?.data?.[0]?.price?.id;

  if (priceId === process.env.STRIPE_ANNUAL_PRICE_ID) return 'annual';
  if (priceId === process.env.STRIPE_MONTHLY_PRICE_ID) return 'divine';

  throw new Error(`Active Stripe subscription ${subscription.id} has an unknown IWAG price`);
}

async function findExactlyOneProfile(column, value) {
  let query = supabase.from('profiles').select(PROFILE_FIELDS);
  query = query.eq(column, value);

  const { data, error } = await query.limit(2);
  if (error) throw error;
  if (!data || data.length === 0) return null;
  if (data.length !== 1) throw new Error(`Multiple Supabase profiles matched ${column}`);
  return data[0];
}

function verifiedAuthEmail(user) {
  return user?.email_confirmed_at && typeof user.email === 'string' && user.email.trim()
    ? user.email.trim().toLowerCase()
    : null;
}

async function findVerifiedAuthUserByEmail(email) {
  if (typeof email !== 'string' || !email.trim()) return null;
  const matches = [];
  const perPage = 1000;
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const users = data?.users || [];
    for (const user of users) {
      if (verifiedAuthEmail(user) && sameEmail(user.email, email)) matches.push(user);
    }
    if (users.length < perPage) break;
  }
  if (matches.length > 1) throw new Error('Multiple confirmed Supabase Auth users matched Stripe email');
  return matches[0] || null;
}

async function resolveProfile({ userId, email }) {
  let authUser;
  if (userId) {
    if (!isUuid(userId)) throw new StripeOwnershipConflictError('Stripe ownership metadata is not a valid IWAG user ID');
    const profile = await findExactlyOneProfile('id', userId);
    if (!profile) throw new Error('No Supabase profile matched explicit Stripe ownership metadata');
    const { data, error } = await supabase.auth.admin.getUserById(profile.id);
    if (error) throw error;
    authUser = data?.user;
    if (!authUser) throw new Error('No Supabase Auth identity matched explicit Stripe ownership metadata');
    return { profile, authUser };
  }

  authUser = await findVerifiedAuthUserByEmail(email);
  if (!authUser) throw new Error('No confirmed Supabase Auth identity matched legacy Stripe email');
  const profile = await findExactlyOneProfile('id', authUser.id);
  if (!profile) throw new Error('No Supabase profile matched verified Auth identity');
  return { profile, authUser };
}

async function retrieveCustomer(customerId) {
  if (!customerId) return null;
  const customer = await stripe.customers.retrieve(customerId);
  return customer && !customer.deleted ? customer : null;
}

async function collectCustomerIds(profile, eventCustomer, verifiedEmail) {
  const customerIds = new Set();
  if (!customerMatchesUser(eventCustomer, profile.id, verifiedEmail)) {
    throw new StripeOwnershipConflictError();
  }
  customerIds.add(eventCustomer.id);
  if (verifiedEmail) {
    for await (const customer of stripe.customers.list({ email: verifiedEmail, limit: 100 })) {
      if (customerMatchesUser(customer, profile.id, verifiedEmail)) customerIds.add(customer.id);
    }
  }

  return customerIds;
}

function subscriptionCustomerId(subscription) {
  return typeof subscription?.customer === 'string'
    ? subscription.customer
    : subscription?.customer?.id;
}

function subscriptionOwnedByProfile(subscription, customerIds, profileId) {
  return customerIds.has(subscriptionCustomerId(subscription)) &&
    ownershipState(subscription, profileId) !== 'conflict';
}

async function collectSubscriptions(customerIds, eventSubscription, profileId) {
  const subscriptions = new Map();
  if (eventSubscription && subscriptionOwnedByProfile(eventSubscription, customerIds, profileId)) {
    subscriptions.set(eventSubscription.id, eventSubscription);
  }

  for (const customerId of customerIds) {
    try {
      for await (const subscription of stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 100
      })) {
        if (subscriptionOwnedByProfile(subscription, customerIds, profileId)) {
          subscriptions.set(subscription.id, subscription);
        }
      }
    } catch (error) {
      if (error?.code !== 'resource_missing') throw error;
    }
  }

  return [...subscriptions.values()];
}

function chooseEntitledSubscription(subscriptions) {
  const entitled = subscriptions
    .map(subscription => ({ subscription, plan: planFromSubscription(subscription) }))
    .filter(candidate => candidate.plan)
    .sort((a, b) => {
      const planDifference = Number(b.plan === 'annual') - Number(a.plan === 'annual');
      if (planDifference !== 0) return planDifference;
      return (b.subscription.created || 0) - (a.subscription.created || 0);
    });

  return entitled[0] || null;
}

function subscriptionPeriodEnd(subscription) {
  return subscription?.current_period_end
    ? new Date(subscription.current_period_end * 1000).toISOString()
    : null;
}

async function updateProfile(profile, values) {
  const { data, error } = await supabase
    .from('profiles')
    .update(values)
    .eq('id', profile.id)
    .select('id');

  if (error) throw error;
  if (!data || data.length !== 1) {
    throw new Error(`Expected one Supabase profile update for ${profile.id}; updated ${data?.length || 0}`);
  }
}

async function reconcileProfileFromSubscription(eventSubscription, fallbackIdentity = {}) {
  const eventCustomerId = typeof eventSubscription.customer === 'string'
    ? eventSubscription.customer
    : eventSubscription.customer?.id;
  const eventCustomer = await retrieveCustomer(eventCustomerId);
  if (!eventCustomer) throw new Error('Stripe customer was not found for subscription event');
  const userId = resolveConsistentOwnerId(
    fallbackIdentity.userId,
    explicitOwnerId(eventSubscription),
    explicitOwnerId(eventCustomer)
  );

  const { profile, authUser } = await resolveProfile({
    userId,
    email: userId ? null : eventCustomer.email
  });
  const customerIds = await collectCustomerIds(profile, eventCustomer, verifiedAuthEmail(authUser));
  const subscriptions = await collectSubscriptions(customerIds, eventSubscription, profile.id);
  const entitled = chooseEntitledSubscription(subscriptions);

  if (entitled) {
    const customerId = typeof entitled.subscription.customer === 'string'
      ? entitled.subscription.customer
      : entitled.subscription.customer?.id;

    await updateProfile(profile, {
      plan: entitled.plan,
      stripe_customer_id: customerId,
      stripe_subscription_id: entitled.subscription.id,
      subscription_status: entitled.subscription.status,
      subscription_current_period_end: subscriptionPeriodEnd(entitled.subscription)
    });
  } else {
    await updateProfile(profile, {
      plan: 'free',
      stripe_customer_id: eventCustomerId || null,
      stripe_subscription_id: null,
      subscription_status: 'inactive',
      subscription_current_period_end: null
    });
  }

  console.log('IWAG SUBSCRIPTION RECONCILED:', {
    profileId: profile.id,
    plan: entitled?.plan || 'free',
    subscriptionId: entitled?.subscription.id || null,
    checkedCustomerCount: customerIds.size
  });
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).send('Method not allowed');
  }

  const sig = req.headers['stripe-signature'];
  const rawBody = await buffer(req);

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      rawBody,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    console.error('IWAG WEBHOOK SIGNATURE FAILED:', error.message);
    return res.status(400).send(`Webhook Error: ${error.message}`);
  }

  try {
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await reconcileProfileFromSubscription(event.data.object);
        break;

      case 'checkout.session.completed': {
        const session = event.data.object;
        if (session.subscription) {
          const subscription = await stripe.subscriptions.retrieve(session.subscription);
          await reconcileProfileFromSubscription(subscription, {
            userId: resolveConsistentOwnerId(session.client_reference_id, session.metadata?.userId),
            email: session.customer_details?.email || session.customer_email || session.metadata?.email
          });
        }
        break;
      }
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('IWAG WEBHOOK HANDLER FAILED:', error);
    return res.status(500).send('Webhook handler failed');
  }
}

// Vercel must leave the request stream untouched so Stripe receives the exact signed bytes.
handler.config = { api: { bodyParser: false } };
module.exports = handler;
module.exports.config = handler.config;
module.exports._test = {
  collectCustomerIds,
  collectSubscriptions,
  findVerifiedAuthUserByEmail,
  reconcileProfileFromSubscription,
  resolveProfile,
  subscriptionOwnedByProfile,
  verifiedAuthEmail
};
