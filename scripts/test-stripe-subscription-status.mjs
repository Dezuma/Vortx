#!/usr/bin/env node
/**
 * Incomplete and paused Stripe subscriptions must not be stored as canceled.
 * Checkout creates the subscription as `incomplete` until payment succeeds, and
 * that created event can be delivered after the later active update.
 */
import assert from 'node:assert/strict'
import { profileStatusFromStripeSubscription } from '../frontend/functions/api/stripe-webhook.js'

assert.equal(profileStatusFromStripeSubscription('active'), 'active')
assert.equal(profileStatusFromStripeSubscription('trialing'), 'trialing')
assert.equal(profileStatusFromStripeSubscription('past_due'), 'past_due')
assert.equal(profileStatusFromStripeSubscription('canceled'), 'canceled')
assert.equal(profileStatusFromStripeSubscription('cancelled'), 'canceled')
assert.equal(profileStatusFromStripeSubscription('unpaid'), 'canceled')
assert.equal(profileStatusFromStripeSubscription('incomplete_expired'), 'canceled')

assert.equal(
  profileStatusFromStripeSubscription('incomplete'),
  null,
  'an incomplete Checkout subscription must not cancel the profile',
)
assert.equal(
  profileStatusFromStripeSubscription('paused'),
  null,
  'a paused subscription must not be stored as canceled',
)
assert.equal(
  profileStatusFromStripeSubscription(''),
  null,
  'a missing status must not cancel the profile',
)
assert.equal(
  profileStatusFromStripeSubscription('some_future_status'),
  null,
  'an unknown Stripe status must not cancel the profile',
)

console.log('stripe subscription status: ok')
