/*
 * Definition problems: things COSMOS accepts at install (or only logs) that are
 * likely to bite during integration. Works on the normalized model (defs.js).
 *
 * Each packet with problems gets `issues`: [{ severity, code, message, items }]
 *   severity  'error'   will misbehave (a packet that can never be identified,
 *                       a default cmd() can't send)
 *             'warning' probably a mistake (COSMOS logs some of these at install)
 *             'info'    worth a look (gaps, missing descriptions)
 *   items     names of the items involved, if any
 */

export const SEVERITIES = ['error', 'warning', 'info']
const RANK = { error: 0, warning: 1, info: 2 }

const INT_TYPES = new Set(['INT', 'UINT'])

/** Theme color for a severity (Vuetify color name), or undefined for notes. */
export function severityColor(severity) {
  if (severity === 'error') return 'openc3-red'
  if (severity === 'warning') return 'openc3-yellow'
  return undefined
}

/** Highest severity in a list of issues, or null. */
export function worstSeverity(issues) {
  let worst = null
  for (const i of issues || [])
    if (worst === null || RANK[i.severity] < RANK[worst]) worst = i.severity
  return worst
}

/** The issues that name this item. */
export function itemIssues(packet, itemName) {
  return (packet.issues || []).filter(
    (i) => i.items && i.items.includes(itemName),
  )
}

/** Check every packet of a normalized target. Adds `issues` to packets; returns the count. */
export function lintTarget(target) {
  let count = 0
  for (const kind of ['cmd', 'tlm']) {
    const packets = target[kind] || []
    const ids = idIndex(packets)
    for (const p of packets) {
      const issues = [...packetIssues(p), ...identificationIssues(p, ids, kind)]
      setIssues(p, issues)
      count += issues.length
    }
  }
  return count
}

/**
 * lintTarget in time slices, so a 100,000-item target (about 100-300 ms of
 * checks) never holds the page for long. `pause` yields to the UI.
 */
export async function lintTargetChunked(target, pause, budgetMs = 12) {
  let count = 0
  let start = performance.now()
  for (const kind of ['cmd', 'tlm']) {
    const packets = target[kind] || []
    const ids = idIndex(packets)
    for (const p of packets) {
      const issues = [...packetIssues(p), ...identificationIssues(p, ids, kind)]
      setIssues(p, issues)
      count += issues.length
      if (performance.now() - start > budgetMs) {
        await pause()
        start = performance.now()
      }
    }
  }
  return count
}

/** One packet on its own (a deep link fetched before its target loaded). */
export function lintPacket(packet) {
  const issues = packetIssues(packet)
  setIssues(packet, issues)
  return issues.length
}

function setIssues(packet, issues) {
  issues.sort((a, b) => RANK[a.severity] - RANK[b.severity])
  if (issues.length) packet.issues = issues
  else delete packet.issues
}

function packetIssues(p) {
  return [
    ...overlapIssues(p),
    ...variableSizeIssues(p),
    ...stateIssues(p),
    ...(p.kind === 'cmd' ? parameterIssues(p) : []),
    ...gapIssues(p),
    ...descriptionIssues(p),
  ]
}

// ---------------------------------------------------------------- identification

function idSignature(p) {
  const ids = p.items.filter((i) => i.isId)
  if (!ids.length) return null
  return ids
    .map(
      (i) =>
        `${i.bitOffset}:${i.bitSize}:${i.dataType}:${i.endianness || ''}:${JSON.stringify(i.idValue)}`,
    )
    .sort()
}

function identifiable(p) {
  return !p.virtual && !p.catchall
}

const MAX_SUBSET_IDS = 8 // 2^8 subsets; real packets have one to three ID items

/** Signatures of the identifiable packets, looked up by key so big targets stay linear. */
function idIndex(packets) {
  const usable = packets.filter(identifiable)
  const sig = new Map() // packet -> sorted signature parts | null
  const byKey = new Map() // signature key -> [packet]
  for (const p of usable) {
    const s = idSignature(p)
    sig.set(p, s)
    if (!s) continue
    const key = s.join('\u0000')
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key).push(p)
  }
  return { count: usable.length, sig, byKey, withIds: byKey.size > 0 }
}

/** Every proper, non-empty subset of a sorted signature, as keys. */
function subsetKeys(parts) {
  const keys = []
  const n = parts.length
  if (n < 2 || n > MAX_SUBSET_IDS) return keys
  for (let mask = 1; mask < (1 << n) - 1; mask++)
    keys.push(parts.filter((_, i) => mask & (1 << i)).join('\u0000'))
  return keys
}

function identificationIssues(p, ids, kind) {
  if (!identifiable(p) || ids.count < 2) return []
  const mine = ids.sig.get(p)
  if (!mine) {
    // When no packet has ID items, the interface identifies packets another
    // way (a protocol that names them, a subpacketizer...), so only a mix counts
    if (kind !== 'tlm' || !ids.withIds) return []
    return [
      {
        severity: 'warning',
        code: 'no-id',
        message:
          'No ID items, while other packets in this target have them, so it matches any packet. COSMOS logs "will match all buffers" at install.',
      },
    ]
  }
  const issues = []
  const idNames = p.items.filter((i) => i.isId).map((i) => i.name)
  for (const o of ids.byKey.get(mine.join('\u0000')) || []) {
    if (o === p) continue
    issues.push({
      severity: kind === 'tlm' ? 'error' : 'warning',
      code: 'id-duplicate',
      message: `Same ID values as ${o.name}: COSMOS can't tell them apart, so one of them is never identified.`,
      items: idNames,
    })
  }
  // Every buffer that matches this packet also matches one checking a subset
  for (const key of subsetKeys(mine))
    for (const o of ids.byKey.get(key) || [])
      issues.push({
        severity: 'warning',
        code: 'id-shadowed',
        message: `${o.name} checks a subset of these ID values, so packets meant for ${p.name} can be identified as ${o.name}.`,
        items: idNames,
      })
  return issues
}

// ---------------------------------------------------------------- layout

function littleEndianBitField(i) {
  return (
    i.endianness === 'LITTLE_ENDIAN' &&
    INT_TYPES.has(i.dataType) &&
    (i.bitOffset % 8 !== 0 || i.bitSize % 8 !== 0)
  )
}

/** Packet.next_bit_offset in COSMOS (packet.rb) */
function nextBitOffset(i) {
  if (i.arraySize !== undefined)
    return i.arraySize > 0 ? i.bitOffset + i.arraySize : i.arraySize
  if (i.bitOffset > 0 && littleEndianBitField(i)) {
    const remaining = 8 - (i.bitOffset % 8)
    if (i.bitSize > remaining) return i.bitOffset + remaining
  }
  return i.bitSize > 0 ? i.bitOffset + i.bitSize : i.bitSize
}

/**
 * The same check COSMOS runs at install (Packet#check_bit_offsets): in sorted
 * order, an item that starts before the previous one ends, without OVERLAP.
 * COSMOS only writes these to its log.
 */
function overlapIssues(p) {
  if (p.ignoreOverlap) return []
  const issues = []
  let expected = null
  let previous = null
  for (const i of p.items) {
    if (i.derived || i.parentItem) continue
    if (expected !== null && i.bitOffset < expected && !i.overlap) {
      issues.push({
        severity: 'warning',
        code: 'overlap',
        message: `Overlaps ${previous.name} at bit ${i.bitOffset} without OVERLAP. COSMOS logs this at install; add OVERLAP if it is intended.`,
        items: [i.name, previous.name],
      })
    }
    expected = nextBitOffset(i)
    previous = i
  }
  return issues
}

/** Unused bits between fixed items (packets with spares defined have none). */
function gapIssues(p) {
  if (p.accessor && p.accessor !== 'BinaryAccessor') return []
  const fixed = p.items
    .filter(
      (i) =>
        !i.derived &&
        !i.parentItem &&
        i.bitOffset >= 0 &&
        !i.variableBitSize &&
        (i.arraySize ?? i.bitSize) > 0,
    )
    .sort((a, b) => a.bitOffset - b.bitOffset)
  const gaps = []
  let end = 0
  for (const i of fixed) {
    if (i.bitOffset > end) gaps.push([end, i.bitOffset])
    end = Math.max(end, i.bitOffset + (i.arraySize ?? i.bitSize))
  }
  if (!gaps.length) return []
  const bits = gaps.reduce((n, [a, b]) => n + b - a, 0)
  const where = gaps
    .slice(0, 4)
    .map(([a, b]) => (b - a === 1 ? `bit ${a}` : `bits ${a}–${b - 1}`))
    .join(', ')
  return [
    {
      severity: 'info',
      code: 'gap',
      message: `${bits} unused bit${bits === 1 ? '' : 's'} between items: ${where}${gaps.length > 4 ? `, and ${gaps.length - 4} more` : ''}.`,
    },
  ]
}

function variableSizeIssues(p) {
  const names = new Set(p.items.map((i) => i.name))
  return p.items
    .filter(
      (i) => i.variableBitSize && !names.has(i.variableBitSize.lengthItem),
    )
    .map((i) => ({
      severity: 'error',
      code: 'length-item-missing',
      message: `Its size comes from ${i.variableBitSize.lengthItem}, which isn't in this packet.`,
      items: [i.name],
    }))
}

// ---------------------------------------------------------------- items

function stateIssues(p) {
  const issues = []
  for (const i of p.items) {
    const seen = new Map()
    for (const s of i.states || []) {
      const key = JSON.stringify(s.value)
      if (seen.has(key))
        issues.push({
          severity: 'warning',
          code: 'state-duplicate',
          message: `States ${seen.get(key)} and ${s.name} have the same value (${key}), so only one of them is ever shown.`,
          items: [i.name],
        })
      else seen.set(key, s.name)
    }
  }
  return issues
}

function toBig(v) {
  if (typeof v === 'bigint') return v
  if (typeof v === 'number' && Number.isInteger(v)) return BigInt(v)
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return BigInt(v)
  return null
}

function intRange(i) {
  if (!INT_TYPES.has(i.dataType) || !(i.bitSize > 0) || i.bitSize > 64)
    return null
  const n = BigInt(i.bitSize)
  return i.dataType === 'UINT'
    ? [0n, (1n << n) - 1n]
    : [-(1n << (n - 1n)), (1n << (n - 1n)) - 1n]
}

function numeric(v) {
  if (typeof v === 'number') return v
  if (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)))
    return Number(v)
  return null
}

function byteLength(v) {
  if (v && typeof v === 'object' && v.binary) return (v.binary.length - 2) / 2
  return new TextEncoder().encode(String(v)).length
}

function parameterIssues(p) {
  const issues = []
  for (const i of p.items) {
    if (i.derived) continue
    const def = i.default
    const hasDefault = def !== undefined && def !== null
    // STRING / BLOCK default longer than a fixed-size field
    if (
      hasDefault &&
      (i.dataType === 'STRING' || i.dataType === 'BLOCK') &&
      i.bitSize > 0 &&
      i.arraySize === undefined &&
      !i.variableBitSize
    ) {
      const bytes = byteLength(def)
      if (bytes > i.bitSize / 8)
        issues.push({
          severity: 'error',
          code: 'default-too-long',
          message: `The default is ${bytes} bytes but the field holds ${i.bitSize / 8}, so cmd() with the default fails.`,
          items: [i.name],
        })
    }
    // Numeric default outside MINIMUM..MAXIMUM
    const d = numeric(def)
    const min = numeric(i.minimum)
    const max = numeric(i.maximum)
    if (
      hasDefault &&
      d !== null &&
      ((min !== null && d < min) || (max !== null && d > max))
    ) {
      issues.push({
        severity: 'error',
        code: 'default-out-of-range',
        message: `The default ${def} is outside ${i.minimum}..${i.maximum}, so cmd() with the default fails the range check.`,
        items: [i.name],
      })
    }
    // Range wider than the bits can hold
    const range = intRange(i)
    if (range && !i.readConversion && !i.writeConversion) {
      const [lo, hi] = range
      const out = [
        ['minimum', i.minimum],
        ['maximum', i.maximum],
      ].filter(([, v]) => {
        const b = toBig(v)
        return b !== null && (b < lo || b > hi)
      })
      if (out.length)
        issues.push({
          severity: 'warning',
          code: 'range-exceeds-type',
          message: `${out.map(([k, v]) => `${k} ${v}`).join(' and ')} can't fit in ${i.dataType} ${i.bitSize} (${lo}..${hi}).`,
          items: [i.name],
        })
    }
  }
  return issues
}

function descriptionIssues(p) {
  const missing = p.items.filter(
    (i) => !i.derived && !i.isId && !(i.description || '').trim(),
  )
  if (!missing.length) return []
  return [
    {
      severity: 'info',
      code: 'no-description',
      message: `${missing.length} item${missing.length === 1 ? ' has' : 's have'} no description.`,
      items: missing.map((i) => i.name),
    },
  ]
}
