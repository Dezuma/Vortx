/**
 * Fetch + parse SEC Form 4 ownershipDocument XML for transaction legs.
 * Atom titles alone cannot supply code / shares / issuer / trade date.
 */

function clean(value) {
  return String(value ?? '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tag(xml, name) {
  const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i')
  const m = String(xml || '').match(re)
  return m ? m[1] : ''
}

function tagValue(xml, name) {
  const block = tag(xml, name)
  if (!block) return ''
  const nested = block.match(/<value[^>]*>([\s\S]*?)<\/value>/i)
  return clean(nested?.[1] || block)
}

function dateOnly(value) {
  const raw = clean(value)
  const m = raw.match(/(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : null
}

function cikDigits(value) {
  return String(value || '').replace(/\D/g, '').replace(/^0+/, '')
}

/** Every reportingOwner block. Joint filings list more than one. */
export function listReportingOwners(xml) {
  return [...String(xml || '').matchAll(/<reportingOwner\b[\s\S]*?<\/reportingOwner>/gi)]
    .map((match) => match[0])
    .map((block) => {
      const ownerName = tagValue(block, 'rptOwnerName') || clean(tag(block, 'rptOwnerName'))
      const ownerCik = (tagValue(block, 'rptOwnerCik') || clean(tag(block, 'rptOwnerCik'))).replace(/\D/g, '')
      return {
        ownerName: ownerName || null,
        ownerCik: ownerCik || null,
      }
    })
    .filter((owner) => owner.ownerName || owner.ownerCik)
}

/**
 * Pick the XML reporting owner that this Atom entry refers to.
 * A joint Form 4 document lists every owner, but each Atom row is one of them.
 * Returns null when several owners are present and none match this entry.
 */
export function selectReportingOwner(owners, entry = {}) {
  const list = Array.isArray(owners) ? owners : []
  const want = cikDigits(entry.cik || entry.ownerCik || entry.owner_cik)
  if (want) {
    const match = list.find((owner) => cikDigits(owner.ownerCik) === want)
    if (match) return match
  }
  const name = clean(entry.companyName || entry.filer || '').toLowerCase()
  if (name) {
    const match = list.find((owner) => clean(owner.ownerName).toLowerCase() === name)
    if (match) return match
  }
  if (list.length === 1) return list[0]
  return null
}

export function accessionFromAtomId(id) {
  const m = String(id || '').match(/accession-number=([0-9-]+)/i)
  return m ? m[1] : ''
}

export function indexJsonUrlFromAtomLink(link) {
  const href = String(link || '').trim()
  if (!/Archives\/edgar\//i.test(href)) return ''
  return href
    .replace(/-index\.html?(?:#.*)?$/i, '-index.json')
    .replace(/-index\.htm(?:#.*)?$/i, '-index.json')
}

export function pickOwnershipXmlName(items = []) {
  const names = (items || [])
    .map((item) => (typeof item === 'string' ? item : item?.name || ''))
    .map((name) => clean(name))
    .filter(Boolean)
  const preferred = names.find(
    (name) =>
      /\.xml$/i.test(name) &&
      !/xsl/i.test(name) &&
      (/form4/i.test(name) || /ownership/i.test(name) || /^wk-form4/i.test(name.split('/').pop() || '')),
  )
  if (preferred) return preferred
  return (
    names.find((name) => /\.xml$/i.test(name) && !/xsl/i.test(name) && !/ex-/i.test(name)) || ''
  )
}

/**
 * Parse ownershipDocument XML into structured Form 4 fields.
 */
export function parseOwnershipDocument(xmlText) {
  const xml = String(xmlText || '')
  if (!/ownershipDocument/i.test(xml)) return null

  const issuerBlock = tag(xml, 'issuer')
  const owners = listReportingOwners(xml)
  const ownerBlock = tag(xml, 'reportingOwner') || tag(xml, 'reportingOwnerId')
  const issuerName = tagValue(issuerBlock, 'issuerName') || clean(tag(issuerBlock, 'issuerName'))
  const issuerCik = tagValue(issuerBlock, 'issuerCik') || clean(tag(issuerBlock, 'issuerCik'))
  const ticker =
    tagValue(issuerBlock, 'issuerTradingSymbol') || clean(tag(issuerBlock, 'issuerTradingSymbol'))
  const soleOwner = owners.length === 1 ? owners[0] : null
  let ownerName = soleOwner?.ownerName || ''
  let ownerCik = soleOwner?.ownerCik || ''
  if (!owners.length) {
    ownerName =
      tagValue(ownerBlock, 'rptOwnerName') ||
      clean(tag(ownerBlock, 'rptOwnerName')) ||
      tagValue(xml, 'rptOwnerName')
    ownerCik = (
      tagValue(ownerBlock, 'rptOwnerCik') ||
      clean(tag(ownerBlock, 'rptOwnerCik')) ||
      tagValue(xml, 'rptOwnerCik')
    ).replace(/\D/g, '')
  }

  const txBlocks = [
    ...String(xml).matchAll(/<nonDerivativeTransaction[\s\S]*?<\/nonDerivativeTransaction>/gi),
  ].map((m) => m[0])

  const transactions = txBlocks
    .map((block) => {
      const code =
        tagValue(block, 'transactionCode') ||
        clean(tag(tag(block, 'transactionCoding'), 'transactionCode'))
      const sharesRaw =
        tagValue(block, 'transactionShares') ||
        tagValue(tag(block, 'transactionAmounts'), 'transactionShares')
      const priceRaw =
        tagValue(block, 'transactionPricePerShare') ||
        tagValue(tag(block, 'transactionAmounts'), 'transactionPricePerShare')
      const tradeDate =
        dateOnly(tagValue(block, 'transactionDate')) ||
        dateOnly(tag(block, 'transactionDate'))
      const shares = Number(String(sharesRaw).replace(/,/g, ''))
      const price = Number(String(priceRaw).replace(/,/g, ''))
      const amount =
        Number.isFinite(shares) && Number.isFinite(price) && shares > 0 && price >= 0
          ? shares * price
          : Number.isFinite(shares)
            ? shares
            : null
      return {
        code: clean(code).toUpperCase(),
        shares: Number.isFinite(shares) ? shares : null,
        price: Number.isFinite(price) ? price : null,
        amount,
        tradeDate,
      }
    })
    .filter((tx) => tx.code || tx.tradeDate || tx.shares != null)

  // Prefer first open-market P/S leg; else first leg.
  const preferred =
    transactions.find((tx) => tx.code === 'P' || tx.code === 'S') || transactions[0] || null

  return {
    issuerName: issuerName || null,
    issuerCik: issuerCik || null,
    ticker: ticker && ticker !== 'NONE' ? ticker.toUpperCase() : null,
    ownerName: ownerName || null,
    ownerCik: ownerCik || null,
    owners,
    tradeDate: preferred?.tradeDate || null,
    transactionCode: preferred?.code || null,
    shares: preferred?.shares ?? null,
    amount: preferred?.amount ?? null,
    transactionCount: transactions.length,
    transactions,
  }
}

export function ownershipXmlUrlFromIndexHtml(html, pageUrl = '') {
  const hrefs = [...String(html || '').matchAll(/href=["']([^"']+\.xml)["']/gi)].map((m) => m[1])
  const preferred =
    hrefs.find((h) => /ownership\.xml$/i.test(h) && !/\/xsl/i.test(h)) ||
    hrefs.find((h) => /\.xml$/i.test(h) && !/\/xsl/i.test(h) && /form4|ownership|primary/i.test(h)) ||
    hrefs.find((h) => /\.xml$/i.test(h) && !/\/xsl/i.test(h))
  if (!preferred) return ''
  if (/^https?:\/\//i.test(preferred)) return preferred
  if (preferred.startsWith('/')) return `https://www.sec.gov${preferred}`
  try {
    return new URL(preferred, pageUrl || 'https://www.sec.gov/').toString()
  } catch {
    return ''
  }
}

async function resolveOwnershipXmlUrl(entry, deps, headers) {
  const requestText = deps.requestText
  const requestJson = deps.requestJson
  const indexUrl = indexJsonUrlFromAtomLink(entry.link)
  if (indexUrl) {
    try {
      const index = await requestJson(indexUrl, { headers })
      const items = index?.directory?.item || []
      const xmlName = pickOwnershipXmlName(items)
      if (xmlName) {
        const base = indexUrl.replace(/[^/]+$/, '')
        return `${base}${xmlName.replace(/^\//, '')}`
      }
    } catch {
      // Many fresh Form 4s have HTML indexes only; fall through.
    }
  }

  const htmlUrl = String(entry.link || '').trim()
  if (!htmlUrl) return ''
  try {
    const html = await requestText(htmlUrl, {
      headers: { ...headers, accept: 'text/html,application/xhtml+xml,*/*' },
    })
    return ownershipXmlUrlFromIndexHtml(html, htmlUrl)
  } catch {
    return ''
  }
}

/**
 * Enrich an Atom Form 4 entry by fetching ownership XML.
 * @param {object} entry atom entry
 * @param {{ requestText: Function, requestJson: Function, userAgent?: string }} deps
 */
export async function enrichForm4EntryFromOwnership(entry, deps) {
  const requestText = deps?.requestText
  const requestJson = deps?.requestJson
  if (typeof requestText !== 'function' || typeof requestJson !== 'function') return entry

  const headers = {
    accept: 'application/json,application/xml,text/xml,*/*',
    'user-agent': deps.userAgent || 'VortxResearchBot/1.0 (https://vortxmkt.com)',
  }

  const xmlUrl = await resolveOwnershipXmlUrl(entry, deps, headers)
  if (!xmlUrl) return entry

  let xml
  try {
    xml = await requestText(xmlUrl, { headers })
  } catch {
    return entry
  }
  const parsed = parseOwnershipDocument(xml)
  if (!parsed) return entry

  const owner = selectReportingOwner(parsed.owners, entry)
  const atomCik = String(entry?.cik || '').replace(/\D/g, '')
  const atomIsOwner = cikDigits(atomCik) && cikDigits(atomCik) !== cikDigits(parsed.issuerCik)
  const ownerCik = owner?.ownerCik || (atomIsOwner ? atomCik : null)
  const ownerName = owner?.ownerName || null

  return {
    ...entry,
    companyName: ownerName || entry.companyName,
    filer: ownerName || entry.filer || entry.companyName,
    issuer: parsed.issuerName || entry.issuer || '',
    ticker: parsed.ticker || entry.ticker || '',
    transactionCode: parsed.transactionCode || entry.transactionCode || '',
    amount: parsed.amount ?? entry.amount ?? null,
    shares: parsed.shares ?? entry.shares ?? null,
    trade_date: parsed.tradeDate || entry.trade_date || null,
    filing_date: entry.filing_date || parsed.tradeDate || null,
    issuerCik: parsed.issuerCik || entry.issuerCik || null,
    ownerCik,
    ownership_enriched: true,
    ownership_tx_count: parsed.transactionCount,
    ownership_xml_url: xmlUrl,
  }
}
