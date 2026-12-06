/*
 * ICD-style export of packet definitions: CSV for spreadsheets, Markdown for
 * documents and reviews. One row per item, in COSMOS order (the tree's order).
 */
import {
  polynomialEquation,
  segmentedEquations,
  fmtValue,
  fmtEndianness,
  fmtVariableSize,
} from './format.js'

function conversionText(c) {
  if (!c) return ''
  if (c.type === 'polynomial') return polynomialEquation(c.coefficients)
  if (c.type === 'segmented')
    return segmentedEquations(c.segments)
      .map((s) => `${s.when}: ${s.equation}`)
      .join('; ')
  if (c.type === 'generic')
    return `${c.shortName}: ${c.code.trim().replace(/\s*\n\s*/g, '; ')}`
  const params = (c.params || []).filter((p) => p !== null && p !== undefined)
  return params.length
    ? `${c.shortName}(${params.map(fmtValue).join(', ')})`
    : c.shortName
}

function limitsText(l) {
  if (!l) return ''
  return (
    l.sets
      .map((s) =>
        s.type === 'change'
          ? `${s.name}: change ${s.changeType}`
          : `${s.name}: ${[s.redLow, s.yellowLow, s.yellowHigh, s.redHigh].join(' / ')}${s.greenLow !== undefined ? ` (green ${s.greenLow}..${s.greenHigh})` : ''}`,
      )
      .join('; ') + (l.enabled ? '' : ' (disabled)')
  )
}

function statesText(states) {
  return (states || [])
    .map(
      (s) =>
        `${s.name}=${fmtValue(s.value)}${s.hazardous ? ' (hazardous)' : ''}`,
    )
    .join('; ')
}

function sizeText(i) {
  if (i.derived) return ''
  if (i.variableBitSize) return fmtVariableSize(i.variableBitSize)
  return String(i.arraySize ?? i.bitSize)
}

/** Columns: [header, value(item, packet)] */
export const COLUMNS = [
  ['Target', (i, p) => p.target],
  ['Packet', (i, p) => p.name],
  ['Type', (i, p) => (p.kind === 'cmd' ? 'Command' : 'Telemetry')],
  ['Item', (i) => i.name],
  ['Bit offset', (i) => (i.derived ? 'derived' : String(i.bitOffset))],
  [
    'Byte',
    (i) =>
      i.derived || i.bitOffset < 0
        ? ''
        : `${Math.floor(i.bitOffset / 8)}${i.bitOffset % 8 ? `.${i.bitOffset % 8}` : ''}`,
  ],
  ['Bit size', sizeText],
  [
    'Data type',
    (i) =>
      i.derived
        ? `DERIVED${i.readConversion?.convertedType ? ` → ${i.readConversion.convertedType}` : ''}`
        : `${i.dataType}${i.arraySize !== undefined ? `[${i.bitSize > 0 && i.arraySize > 0 ? i.arraySize / i.bitSize : ''}] of ${i.bitSize}` : ''}`,
  ],
  ['Byte order', (i) => (i.derived ? '' : fmtEndianness(i.endianness))],
  ['Units', (i) => [i.units, i.unitsFull].filter(Boolean).join(' / ')],
  ['ID value', (i) => (i.isId ? fmtValue(i.idValue) : '')],
  ['Minimum', (i) => fmtValue(i.minimum)],
  ['Maximum', (i) => fmtValue(i.maximum)],
  [
    'Default',
    (i) =>
      i.default === undefined
        ? i.required
          ? 'REQUIRED'
          : ''
        : fmtValue(i.default),
  ],
  [
    'Conversion',
    (i) =>
      [
        i.readConversion && `read: ${conversionText(i.readConversion)}`,
        i.writeConversion && `write: ${conversionText(i.writeConversion)}`,
      ]
        .filter(Boolean)
        .join('; '),
  ],
  ['States', (i) => statesText(i.states)],
  ['Limits', (i) => limitsText(i.limits)],
  ['Description', (i) => i.description || ''],
  [
    'Problems',
    (i, p) =>
      (p.issues || [])
        .filter((x) => x.severity !== 'info' && x.items?.includes(i.name))
        .map((x) => x.message)
        .join(' '),
  ],
]

/** Columns worth showing for these packets (drops command-only ones for telemetry). */
function columnsFor(packets) {
  const anyCmd = packets.some((p) => p.kind === 'cmd')
  const cmdOnly = new Set(['Minimum', 'Maximum', 'Default'])
  return COLUMNS.filter(([h]) => anyCmd || !cmdOnly.has(h))
}

export function icdRows(packets) {
  const cols = columnsFor(packets)
  const rows = []
  for (const p of packets)
    for (const i of p.items) rows.push(cols.map(([, f]) => f(i, p) ?? ''))
  return { headers: cols.map(([h]) => h), rows }
}

function csvCell(v) {
  let s = String(v)
  // Spreadsheets run cells starting with these as formulas
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = "'" + s
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** RFC 4180 CSV with a UTF-8 BOM so Excel reads Ω and µ correctly. */
export function toCsv(packets) {
  const { headers, rows } = icdRows(packets)
  return (
    '﻿' +
    [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') +
    '\r\n'
  )
}

function mdCell(v) {
  return String(v)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/\r?\n/g, '<br>')
}

/** One section per packet: heading, description, item table. */
export function toMarkdown(packets) {
  const out = []
  for (const p of packets) {
    const { headers, rows } = icdRows([p])
    const keep = headers
      .map((h, n) => n)
      .filter((n) => !['Target', 'Packet', 'Type'].includes(headers[n]))
      .filter((n) => rows.some((r) => r[n] !== ''))
    out.push(
      `## ${mdCell(p.target)} ${mdCell(p.name)} (${p.kind === 'cmd' ? 'command' : 'telemetry'})`,
      '',
    )
    if (p.description) out.push(mdCell(p.description), '')
    if (p.hazardous)
      out.push(
        `**Hazardous**${p.hazardousDescription ? `: ${mdCell(p.hazardousDescription)}` : ''}`,
        '',
      )
    out.push(
      `| ${keep.map((n) => headers[n]).join(' | ')} |`,
      `| ${keep.map(() => '---').join(' | ')} |`,
      ...rows.map((r) => `| ${keep.map((n) => mdCell(r[n])).join(' | ')} |`),
      '',
    )
  }
  return out.join('\n')
}

/** Offer text as a file download (browser only). */
export function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** A file name from parts, safe on every OS. */
export function exportName(parts, ext) {
  return (
    parts
      .filter(Boolean)
      .join('_')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') +
    '.' +
    ext
  )
}
