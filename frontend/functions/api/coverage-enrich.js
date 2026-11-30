import { json, supabaseRest, hasSupabase } from '../lib/supabase-rest.js'
import { enrichEventsWithNewsCoverage } from '../lib/news-coverage.js'
import { rateLimit, rateLimitResponse } from '../lib/rate-limit.js'

const COVERAGE_EVENT_TYPES = new Set(['form_4', 'congress_trade', 'institutional_13f'])

/**
 * Build coverage inputs from stored filings only.
 * Client dates, tickers, and names are ignored so a caller cannot backdate detection.
 */
export function coverageEventsFromRecords(rows) {
  return (rows || [])
    .filter((row) => row?.id && COVERAGE_EVENT_TYPES.has(String(row.event_type || '')))
    .map((row) => ({
      id: row.id,
      event_type: row.event_type,
      title: row.title || '',
      summary: row.summary || '',
      filing_date: row.filing_date || null,
      created_at: row.created_at || null,
    }))
}

/**
 * POST { events: [{ id }] }
 * Returns { ok, coverage: { [eventId]: { detected_at, news_mentioned_at, ... } } }
 * Rate-limited. Dates and names come from legal_events, not the request body.
 */
export async function onRequestPost({ request, env }) {
  const retryAfter = rateLimit(request, { keyPrefix: 'coverage-enrich', limit: 20, windowMs: 60_000 })
  if (retryAfter) return rateLimitResponse(retryAfter)

  let body = {}
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, error: 'invalid_json', coverage: {} }, { status: 400 })
  }

  const events = Array.isArray(body?.events) ? body.events.slice(0, 40) : []
  if (!events.length) {
    return json({ ok: true, coverage: {}, source: 'news_rss' })
  }

  const requestedIds = [
    ...new Set(events.map((row) => String(row?.id || '').trim()).filter(Boolean)),
  ].slice(0, 40)

  if (!hasSupabase(env)) {
    return json({ ok: false, error: 'supabase_unconfigured', coverage: {} }, { status: 503 })
  }

  let knownEvents = []
  if (requestedIds.length) {
    try {
      const rows = await supabaseRest(
        env,
        `legal_events?select=id,event_type,title,summary,filing_date,created_at&id=in.(${requestedIds.map((id) => encodeURIComponent(id)).join(',')})`,
      )
      knownEvents = coverageEventsFromRecords(rows)
    } catch {
      return json({ ok: false, error: 'event_lookup_failed', coverage: {} }, { status: 503 })
    }
  }

  if (!knownEvents.length) {
    return json({ ok: true, coverage: {}, source: 'news_rss', checked: 0, rejected: events.length })
  }

  try {
    const enriched = await enrichEventsWithNewsCoverage(knownEvents, {
      maxEvents: Math.min(24, knownEvents.length),
      concurrency: 4,
      budgetMs: 5000,
      env,
      supabaseRest,
    })
    const coverage = {}
    for (const event of enriched) {
      if (!event?.id || !event?.news_mentioned_at) continue
      coverage[event.id] = {
        detected_at: event.detected_at || event.created_at || null,
        news_mentioned_at: event.news_mentioned_at,
        coverage_first_seen_at: event.coverage_first_seen_at || event.news_mentioned_at,
        coverage_source: event.signal_meta?.coverage_source || 'news_rss',
        coverage_title: event.signal_meta?.coverage_title || null,
      }
    }
    return json(
      {
        ok: true,
        coverage,
        source: 'news_rss',
        checked: knownEvents.length,
        rejected: Math.max(0, events.length - knownEvents.length),
      },
      { headers: { 'cache-control': 'private, max-age=30' } },
    )
  } catch (error) {
    return json(
      {
        ok: false,
        error: error instanceof Error ? error.message : 'coverage_enrich_failed',
        coverage: {},
      },
      { status: 500 },
    )
  }
}

export async function onRequestGet() {
  return json({
    ok: true,
    usage: 'POST /api/coverage-enrich with { events: [...] }',
  })
}
