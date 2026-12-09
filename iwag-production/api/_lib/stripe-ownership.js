'use strict';

class StripeOwnershipConflictError extends Error {
  constructor(message = 'Stripe ownership metadata conflicts with the authenticated IWAG account') {
    super(message);
    this.name = 'StripeOwnershipConflictError';
    this.code = 'stripe_ownership_conflict';
  }
}

function sameEmail(left, right) {
  return typeof left === 'string' && typeof right === 'string' &&
    left.trim().length > 0 && left.trim().toLowerCase() === right.trim().toLowerCase();
}

function explicitOwnerId(resource) {
  const value = resource?.metadata?.userId;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function ownershipState(resource, userId) {
  const ownerId = explicitOwnerId(resource);
  if (!ownerId) return 'absent';
  return ownerId === userId ? 'match' : 'conflict';
}

function customerMatchesUser(customer, userId, confirmedEmail) {
  if (!customer || customer.deleted) return false;
  const state = ownershipState(customer, userId);
  if (state === 'conflict') return false;
  if (state === 'match') return true;
  return sameEmail(customer.email, confirmedEmail);
}

function subscriptionMatchesUser(subscription, customer, userId, confirmedEmail) {
  if (!customerMatchesUser(customer, userId, confirmedEmail)) return false;
  return ownershipState(subscription, userId) !== 'conflict';
}

function resolveConsistentOwnerId(...values) {
  const ownerIds = values
    .map(value => typeof value === 'string' && value.trim() ? value.trim() : null)
    .filter(Boolean);
  if (!ownerIds.length) return null;
  if (new Set(ownerIds).size !== 1) throw new StripeOwnershipConflictError();
  return ownerIds[0];
}

module.exports = {
  StripeOwnershipConflictError,
  customerMatchesUser,
  explicitOwnerId,
  ownershipState,
  resolveConsistentOwnerId,
  sameEmail,
  subscriptionMatchesUser
};
