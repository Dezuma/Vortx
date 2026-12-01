#!/usr/bin/env node
import {
  buildContractorCheckResults,
  isContractorMatchAcceptable,
  isContractorRelevantEvent,
  jurisdictionMatchesState,
  normalizeUsState,
  relativeRecencyLabel,
} from '../frontend/functions/lib/contractor-check.js'

let failed = 0
function check(label, fn) {
  try {
    fn()
    console.log(`ok ${label}`)
  } catch (error) {
    failed += 1
    console.error(`fail ${label}:`, error instanceof Error ? error.message : error)
  }
}

check('normalizes US state abbreviations', () => {
  const tx = normalizeUsState('TX')
  if (tx.abbr !== 'TX' || tx.label !== 'Texas') throw new Error('bad tx')
})

check('filters contractor-relevant events', () => {
  const sourceById = new Map([['s1', { record_type: 'bankruptcy_docket' }]])
  if (!isContractorRelevantEvent({ event_type: 'warn_notice', source_id: 's1' }, sourceById)) {
    throw new Error('should ignore warn')
  }
  if (!isContractorRelevantEvent({ event_type: 'civil_docket', title: 'mechanics lien', source_id: 's1' }, sourceById)) {
    throw new Error('should match lien')
  }
})

check('builds free binary result with locked previews', () => {
  const data = {
    entities: [{ id: 'e1', canonical_name: 'Apex Roofing LLC', jurisdiction: 'Texas' }],
    events: [
      {
        id: 'ev1',
        entity_id: 'e1',
        event_type: 'civil_docket',
        title: 'Mechanics lien filing',
        summary: 'construction lien',
        source_id: 's1',
        jurisdiction: 'Texas',
        filing_date: '2026-04-01',
        severity: 80,
      },
    ],
    scores: [],
    sources: [{ id: 's1', record_type: 'civil_docket', name: 'CourtListener Lien Search' }],
  }
  const result = buildContractorCheckResults(data, { unlocked: false, stateAbbr: 'TX' })
  if (!result.has_records || result.record_count !== 1) throw new Error('expected one record')
  if (!result.records[0].locked || !result.records[0].teaser_line.includes('ago')) {
    throw new Error('expected locked teaser with recency')
  }
})

check('relative recency label', () => {
  const label = relativeRecencyLabel(new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10))
  if (!/month/.test(label)) throw new Error(`unexpected label: ${label}`)
})

check('rejects weak entity matches like State Farm vs State Street', () => {
  const accepted = isContractorMatchAcceptable('State Farm', {
    entity_id: 'x',
    name: 'STATE STREET CORP',
    confidence: 0.554,
  })
  if (accepted) throw new Error('should reject weak match')
})

check('does not treat state abbreviations as substrings', () => {
  if (jurisdictionMatchesState('King County, Washington', 'CO')) {
    throw new Error('county must not match Colorado')
  }
  if (jurisdictionMatchesState('US-IL-Cook', 'CO')) {
    throw new Error('Cook must not match Colorado')
  }
  if (!jurisdictionMatchesState('US-IL-Cook', 'IL')) {
    throw new Error('US-IL-Cook should match Illinois')
  }
  if (jurisdictionMatchesState('Miami, Florida', 'OR')) {
    throw new Error('Florida must not match Oregon')
  }
  if (jurisdictionMatchesState('New York', 'NE')) {
    throw new Error('New York must not match Nebraska')
  }
  if (jurisdictionMatchesState('Charleston, West Virginia', 'VA')) {
    throw new Error('West Virginia must not match Virginia')
  }
  if (!jurisdictionMatchesState('Charleston, West Virginia', 'WV')) {
    throw new Error('West Virginia should match')
  }
  if (jurisdictionMatchesState('Washington County, Arkansas', 'WA')) {
    throw new Error('Washington County, Arkansas must not match Washington')
  }
  if (!jurisdictionMatchesState('Washington County, Arkansas', 'AR')) {
    throw new Error('Arkansas should match')
  }
  if (!jurisdictionMatchesState('txsd', 'TX') || jurisdictionMatchesState('txsd', 'SD')) {
    throw new Error('txsd should match Texas only')
  }
  if (!jurisdictionMatchesState('nysd', 'NY') || jurisdictionMatchesState('nysd', 'SD')) {
    throw new Error('nysd should match New York only')
  }
  if (!jurisdictionMatchesState('Bexar County, Texas', 'TX') || jurisdictionMatchesState('Bexar County, Texas', 'CO')) {
    throw new Error('Bexar County should match Texas only')
  }
})

check('drops out-of-state liens from the searched state', () => {
  const data = {
    entities: [{ id: 'e1', canonical_name: 'Apex Roofing LLC', jurisdiction: 'US-IL-Cook' }],
    events: [
      {
        id: 'ev1',
        entity_id: 'e1',
        event_type: 'civil_docket',
        title: 'Mechanics lien filing',
        summary: 'construction lien',
        source_id: 's1',
        jurisdiction: 'US-IL-Cook',
        filing_date: '2026-04-01',
        severity: 80,
      },
    ],
    scores: [],
    sources: [{ id: 's1', record_type: 'civil_docket', name: 'Cook County Recorder Public Index' }],
  }
  const colorado = buildContractorCheckResults(data, { unlocked: false, stateAbbr: 'CO' })
  if (colorado.has_records || colorado.record_count !== 0) {
    throw new Error('Cook County lien must not be reported in Colorado')
  }
  const illinois = buildContractorCheckResults(data, { unlocked: false, stateAbbr: 'IL' })
  if (!illinois.has_records || illinois.record_count !== 1) {
    throw new Error('Cook County lien should be reported in Illinois')
  }
})

check('accepts exact entity matches', () => {
  const accepted = isContractorMatchAcceptable('BCS AD 2 LLC', {
    entity_id: 'x',
    name: 'BCS AD 2 LLC',
    confidence: 1,
  })
  if (!accepted) throw new Error('should accept exact match')
})

if (failed) process.exit(1)
console.log('\nContractor check unit tests passed.')
