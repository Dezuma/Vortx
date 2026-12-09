#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseCaliforniaWarnXlsx, excelSerialToIsoDate } from '../frontend/functions/lib/warn-xlsx.js'
import {
  isPositionalWarnRecordId,
  mapCaliforniaWarnRows,
  mapIllinoisWarnRows,
  mapNewYorkWarnRows,
  parseCsvRows,
  sodaWarnPageParams,
  WARN_PUBLIC_LOOKBACK_DAYS,
  warnPublicLookbackCutoff,
  warnSourceRecordId,
} from '../frontend/functions/lib/warn-ingest.js'
import { JOB_SAFETY_UNLOCK_WINDOW_DAYS } from '../frontend/functions/lib/job-safety-score.js'
import { warnSeverityFromWorkers } from '../frontend/functions/lib/warn-notice.js'

let failed = 0
async function check(label, fn) {
  try {
    await fn()
    console.log(`ok ${label}`)
  } catch (error) {
    failed += 1
    console.error(`fail ${label}:`, error instanceof Error ? error.message : error)
  }
}

await check('converts excel serial dates', async () => {
  const date = excelSerialToIsoDate(46203)
  if (!date || !date.startsWith('2026-')) throw new Error(`expected 2026 date, got ${date}`)
})

await check('parses california warn xlsx fixture', async () => {
  const buffer = readFileSync(new URL('../test/fixtures/warn_report1.xlsx', import.meta.url))
  const rows = await parseCaliforniaWarnXlsx(buffer)
  if (!rows.length) throw new Error('expected CA rows')
  if (!rows[0].company) throw new Error('missing company')
  const mapped = mapCaliforniaWarnRows(rows, {
    slug: 'california-warn-notices',
    jurisdiction: 'CA',
    source_url: 'https://edd.ca.gov/siteassets/files/jobs_and_training/warn/warn_report1.xlsx',
  })
  if (!mapped[0].event.entity_name) throw new Error('missing mapped entity')
})

await check('parses new york warn csv fixture', async () => {
  const text = readFileSync(new URL('../test/fixtures/ny-warn-sample.csv', import.meta.url), 'utf8')
  const rows = parseCsvRows(text)
  if (rows.length < 2) throw new Error('expected NY rows')
  const mapped = mapNewYorkWarnRows(rows, {
    slug: 'new-york-warn-notices',
    jurisdiction: 'NY',
    source_url: 'https://public.tableau.com/views/WorkerAdjustmentRetrainingNotificationWARN/WARN',
  })
  const large = mapped.find((record) => Number(record.event.amount) >= 100)
  if (!large) throw new Error('expected a large NY layoff in fixture')
  if (warnSeverityFromWorkers(large.event.amount) < 80) throw new Error('NY large layoff should reach case-draft severity')
})

await check('maps illinois warn api rows', async () => {
  const mapped = mapIllinoisWarnRows(
    [
      {
        Id: 9130,
        IebsId: '20260709002',
        LocationName: 'Eurofins Environment Testing North Central, LLC',
        City: 'Geneva',
        State: 'IL',
        InitialReportDate: '2026-07-07T00:00:00',
        ExpectedLayoff: '2026-09-30T00:00:00',
        LayoffCount: 29,
        Reason: 'Mass Layoff',
        LayoffType: 'State',
        IndustryName: 'Professional and Technical Services',
      },
    ],
    {
      slug: 'illinois-warn-notices',
      jurisdiction: 'IL',
      source_url: 'https://apps.illinoisworknet.com/iebs/api/public/searchWarn',
    },
  )
  if (mapped[0].raw.source_record_id !== 'il-warn-20260709002') {
    throw new Error(`unexpected id ${mapped[0].raw.source_record_id}`)
  }
  if (mapped[0].event.filing_date !== '2026-07-07') throw new Error(mapped[0].event.filing_date)
})

await check('pages Texas WARN across the paid job-safety window', async () => {
  if (WARN_PUBLIC_LOOKBACK_DAYS !== JOB_SAFETY_UNLOCK_WINDOW_DAYS) {
    throw new Error('WARN lookback drifted from the paid job-safety window')
  }
  const cutoff = warnPublicLookbackCutoff(new Date('2026-12-09T12:00:00Z'))
  if (cutoff !== '2024-12-09') throw new Error(`unexpected cutoff ${cutoff}`)
  const page = sodaWarnPageParams(
    { $select: ':*,*', $order: 'wfdd_received_date DESC' },
    { offset: 1000, pageSize: 1000, dateField: 'wfdd_received_date', cutoff },
  )
  if (page.$limit !== '1000') throw new Error(`page was capped at ${page.$limit}`)
  if (page.$offset !== '1000') throw new Error(`missing offset ${page.$offset}`)
  if (page.$where !== "wfdd_received_date >= '2024-12-09'") throw new Error(page.$where)
  const unchanged = sodaWarnPageParams({ $limit: '250', $order: 'received_date DESC' }, { offset: 0, pageSize: 250 })
  if (unchanged.$where) throw new Error('date filter applied without a date field')
})

await check('keeps a stable id when a newer Texas notice arrives', async () => {
  const source = { slug: 'texas-warn-notices' }
  const row = {
    ':id': 'row-6ry8.cai3~8v6c',
    job_site_name: 'JPMorgan Chase & Co.',
    wfdd_received_date: '2026-06-23T00:00:00.000',
    city_name: 'Plano',
  }
  const id = warnSourceRecordId(source, row, 0)
  if (id !== 'socrata:row-6ry8.cai3~8v6c') throw new Error(id)
  if (isPositionalWarnRecordId(source.slug, id)) throw new Error('stable id looked positional')
  if (!isPositionalWarnRecordId(source.slug, 'texas-warn-notices-1')) {
    throw new Error('index slot was not recognized')
  }
  if (isPositionalWarnRecordId(source.slug, 'texas-warn-notices-1a')) {
    throw new Error('non-numeric suffix was treated as positional')
  }
})

if (failed) process.exit(1)
console.log('\nWARN adapter tests passed.')
