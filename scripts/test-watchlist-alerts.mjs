import assert from 'node:assert/strict'
import { buildWatchAlertCopy, runWatchlistAlertJob } from '../frontend/functions/lib/watchlist-alerts.js'

const copy = buildWatchAlertCopy(
  {
    event_type: 'form_4',
    filing_date: '2026-07-30',
    title: 'Form 4 insider filing: Example Officer',
  },
  'Example Officer',
)

assert.match(copy.subject, /Example Officer/)
assert.match(copy.headline, /new insider form 4/i)
assert.ok(!copy.subject.includes('—'))
assert.ok(!copy.body.includes('—'))

const watched = {
  id: 'evt-watched',
  entity_id: 'ent-watched',
  event_type: 'form_4',
  title: 'Form 4 insider filing: Watched Insider',
  filing_date: '2026-12-06',
  created_at: '2026-12-06T10:00:00.000Z',
}

function fillerEvent(index) {
  return {
    id: `evt-new-${index}`,
    entity_id: `ent-new-${index}`,
    event_type: 'institutional_13f',
    title: '13F-HR institutional filing',
    filing_date: '2026-12-06',
    created_at: '2026-12-06T12:00:00.000Z',
  }
}

const pages = []
async function supabaseRest(_env, path) {
  if (path.startsWith('legal_events?')) {
    const limit = Number(path.match(/[?&]limit=(\d+)/)?.[1] || 0)
    const offset = Number(path.match(/[?&]offset=(\d+)/)?.[1] || 0)
    pages.push({ limit, offset })
    assert.ok(limit > 80, `lookback page should scan past the old 80-row cap, got limit=${limit}`)
    if (offset === 0) return Array.from({ length: limit }, (_, index) => fillerEvent(index))
    if (offset === limit) return [watched]
    return []
  }
  if (path.includes('entity_watchlist_members')) {
    return path.includes('ent-watched')
      ? [{ watchlist_id: 'wl-1', entity_id: 'ent-watched', created_at: '2026-12-01T00:00:00.000Z' }]
      : []
  }
  if (path.includes('source=eq.desk_star')) return []
  if (path.includes('entity_watchlists')) {
    return [{ id: 'wl-1', user_id: 'user-1', metadata: {} }]
  }
  if (path.includes('app_profiles')) {
    return [{
      user_id: 'user-1',
      email: 'watcher@example.com',
      plan: 'galactic',
      role: 'customer',
      subscription_status: 'active',
      updated_at: '2026-12-06T00:00:00.000Z',
    }]
  }
  if (path.includes('entities?')) {
    return path.includes('ent-watched')
      ? [{ id: 'ent-watched', canonical_name: 'Watched Insider' }]
      : []
  }
  if (path.includes('watchlist_alert_deliveries') || path.includes('entitlements?')) return []
  throw new Error(`unexpected supabase path: ${path}`)
}

const job = await runWatchlistAlertJob({}, supabaseRest, { dryRun: true })
assert.equal(job.ok, true)
assert.equal(job.sent, 1)
assert.ok(job.scanned > 80)
assert.ok(pages.some((page) => page.offset > 0), 'expected a second lookback page')
console.log('test-watchlist-alerts: ok')
