#!/usr/bin/env node
/**
 * Unstarring a filer must not remove an issuer the user starred separately.
 */
import assert from 'node:assert/strict'
import { membersAfterUnstar } from '../frontend/functions/lib/watchlist-issuer-link.js'

const issuer = 'issuer-apple'
const filer = 'filer-cook'
const other = 'filer-other'

const kept = membersAfterUnstar(
  [issuer, filer],
  { [filer]: issuer, [other]: issuer },
  filer,
)

assert.deepEqual(kept.memberIds, [issuer])
assert.deepEqual(kept.autoIssuers, { [other]: issuer })

const filerOnly = membersAfterUnstar([filer], { [filer]: issuer }, filer)
assert.deepEqual(filerOnly.memberIds, [])
assert.deepEqual(filerOnly.autoIssuers, {})

console.log('watchlist unstar keeps an independent issuer: ok')
