#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseCaliforniaWarnXlsx, excelSerialToIsoDate } from '../frontend/functions/lib/warn-xlsx.js'
import {
  mapCaliforniaWarnRows,
  mapIllinoisWarnRows,
  mapNewYorkWarnRows,
  parseCsvRows,
} from '../frontend/functions/lib/warn-ingest.js'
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

await check('keeps each new york worksite when tableau index repeats', async () => {
  const source = {
    slug: 'new-york-warn-notices',
    jurisdiction: 'NY',
    source_url: 'https://public.tableau.com/views/WorkerAdjustmentRetrainingNotificationWARN/WARN',
  }
  const row = (name, address) => ({
    'Business Legal Name': name,
    'Date of WARN Notice ': '2026-05-04',
    'Date Layoff/Closure Starts': '2026-07-06',
    'Impacted Site County': 'Kings',
    'Impacted Site Address': address,
    'Number of Affected Workers ': '40',
    Index: '1',
  })
  const rows = [
    row('Air Company Holdings Inc.', '10 Grand Street Brooklyn, NY, 11211'),
    row('Other Employer LLC', '1 Main Street Buffalo, NY, 14201'),
    row('Air Company Holdings Inc.', '94 Scott Ave Brooklyn, NY, 11237'),
  ]
  const mapped = mapNewYorkWarnRows(rows, source)
  const ids = mapped.map((record) => record.raw.source_record_id)
  if (new Set(ids).size !== 3) throw new Error(`collapsed worksites: ${ids.join(' | ')}`)
  if (ids.some((id) => id === 'ny-warn-1')) throw new Error('tableau index was used as the record id')
  const again = mapNewYorkWarnRows(rows, source).map((record) => record.raw.source_record_id)
  if (again.join('\n') !== ids.join('\n')) throw new Error('worksite ids changed on a second pass')
  if (mapped[0].event.entity_name !== 'Air Company Holdings Inc.') throw new Error(mapped[0].event.entity_name)
  if (mapped[1].event.entity_name !== 'Other Employer LLC') throw new Error(mapped[1].event.entity_name)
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

if (failed) process.exit(1)
console.log('\nWARN adapter tests passed.')
