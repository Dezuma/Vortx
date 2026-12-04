/**
 * Resolve an issuer entity id for a Form 4 (person) watch so alerts can match
 * filer OR issuer filings.
 */
import { deriveTradingSignalMeta } from './trading-filings.js'

export async function resolveLinkedIssuerEntity(env, supabaseRest, filerEntityId) {
  const filerId = String(filerEntityId || '').trim()
  if (!filerId) return null

  let events = []
  try {
    events = await supabaseRest(
      env,
      `legal_events?select=id,entity_id,event_type,title,summary&entity_id=eq.${encodeURIComponent(filerId)}&event_type=eq.form_4&order=filing_date.desc&limit=3`,
    )
  } catch {
    return null
  }

  const event = (events || [])[0]
  if (!event) return null
  const meta = deriveTradingSignalMeta(event)
  const ticker = String(meta.ticker_label || '').trim().toUpperCase()
  const issuerLabel = String(meta.issuer_label || '').trim()

  if (ticker) {
    try {
      const byTicker = await supabaseRest(
        env,
        `entities?select=id,canonical_name,ticker&ticker=eq.${encodeURIComponent(ticker)}&limit=5`,
      )
      const match = (byTicker || []).find((row) => String(row.id) !== filerId)
      if (match?.id) {
        return {
          issuer_entity_id: match.id,
          ticker,
          issuer_name: match.canonical_name || issuerLabel || null,
        }
      }
    } catch {
      // fall through
    }
  }

  if (issuerLabel && issuerLabel.length >= 3) {
    try {
      const byName = await supabaseRest(
        env,
        `entities?select=id,canonical_name,ticker&canonical_name=ilike.${encodeURIComponent(issuerLabel)}&limit=5`,
      )
      const match = (byName || []).find((row) => String(row.id) !== filerId)
      if (match?.id) {
        return {
          issuer_entity_id: match.id,
          ticker: String(match.ticker || ticker || '').toUpperCase() || null,
          issuer_name: match.canonical_name || issuerLabel,
        }
      }
    } catch {
      // ignore
    }
  }

  return ticker || issuerLabel
    ? { issuer_entity_id: null, ticker: ticker || null, issuer_name: issuerLabel || null }
    : null
}

/**
 * Drop a filer from a desk watchlist and forget that filer's issuer link.
 * An issuer starred on its own stays a member. Issuer links are metadata for
 * alerts; they are not a second membership to delete.
 * @param {Iterable<string>} memberIds
 * @param {Record<string, string>} autoIssuers
 * @param {string} entityId
 */
export function membersAfterUnstar(memberIds, autoIssuers, entityId) {
  const filerId = String(entityId || '').trim()
  const nextMembers = []
  const seen = new Set()
  for (const id of memberIds || []) {
    const value = String(id || '').trim()
    if (!value || value === filerId || seen.has(value)) continue
    seen.add(value)
    nextMembers.push(value)
  }
  const nextIssuers = {}
  for (const [filer, issuer] of Object.entries(autoIssuers || {})) {
    if (String(filer) === filerId) continue
    const issuerId = String(issuer || '').trim()
    if (issuerId) nextIssuers[filer] = issuerId
  }
  return { memberIds: nextMembers, autoIssuers: nextIssuers }
}
