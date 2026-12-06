/*
 * Normalization of COSMOS packet JSON into the Definition Explorer model.
 *
 * This is the ONLY file that knows the key names COSMOS uses in the packet
 * hashes returned by get_all_tlm / get_all_cmds / get_tlm / get_cmd. If a
 * future COSMOS version renames a key, fix it here.
 *
 * Source of truth for the keys (COSMOS 7.6):
 *   openc3/lib/openc3/packets/packet.rb          Packet#as_json
 *   openc3/lib/openc3/packets/packet_item.rb     PacketItem#as_json
 *   openc3/lib/openc3/packets/structure_item.rb  StructureItem#as_json
 *   openc3/lib/openc3/conversions/conversion.rb  Conversion#as_json
 */

export const KINDS = ['cmd', 'tlm']

/** Make a value safe for display, JSON and the search index. */
export function plainValue(v) {
  if (v === undefined) return undefined
  if (v === null) return null
  if (typeof v === 'bigint') return v.toString()
  if (Array.isArray(v)) return v.map(plainValue)
  if (typeof v === 'object') {
    // Ruby Infinity, -Infinity and NaN (e.g. MIN/MAX of POS_INFINITY) serialize as
    // {"json_class":"Float","raw":"-Infinity"}. Kept as text so JSON can hold them.
    if (v.json_class === 'Float' && typeof v.raw === 'string') return v.raw
    // Ruby binary strings serialize as {"json_class":"String","raw":[...bytes]}
    if (
      Array.isArray(v.raw) &&
      (v.json_class === 'String' || Object.keys(v).length <= 2)
    ) {
      return { binary: bytesToHex(v.raw) }
    }
    const out = {}
    for (const [k, val] of Object.entries(v)) out[k] = plainValue(val)
    return out
  }
  return v
}

/**
 * A text field as a string. COSMOS sends any string with characters outside
 * Latin-1 (en dashes, curly quotes, ohm signs...) or control characters as
 * {"json_class":"String","raw":[...bytes]}, even in descriptions.
 */
export function textValue(v) {
  if (v === undefined || v === null || v === false) return ''
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map(textValue).filter(Boolean).join('\n')
  if (typeof v !== 'object') return String(v)
  if (Array.isArray(v.raw)) {
    const bytes = Uint8Array.from(v.raw, Number)
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return new TextDecoder('windows-1252').decode(bytes)
    }
  }
  return JSON.stringify(plainValue(v))
}

const optionalText = (v) => textValue(v) || undefined

export function bytesToHex(bytes) {
  return (
    '0x' +
    bytes
      .map((b) => Number(b).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}

/** "OpenC3::PolynomialConversion" or "openc3.conversions.x.PolynomialConversion" -> "PolynomialConversion" */
export function shortClassName(name) {
  if (!name) return ''
  let s = String(name)
  // Ruby objects serialized with to_s: "#<ExampleLimitsResponse:0x00007f...>"
  const m = s.match(/^#<((?:\w+(?:::|\.))*\w+)/)
  if (m) s = m[1]
  // Python plugins give the file instead: "openc3/conversions/unix_time_conversion.py"
  const file = s.match(/(?:^|\/)([^/]+)\.(?:py|rb)$/)
  if (file)
    return file[1]
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join('')
  const parts = s.split(/::|\./)
  return parts[parts.length - 1]
}

function num(v) {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

export function normalizeConversion(raw) {
  if (!raw || typeof raw !== 'object') return null
  const className = raw.class || raw.class_name || ''
  const short = shortClassName(className)
  const params = raw.params === undefined ? [] : plainValue(raw.params)
  const conv = {
    className,
    shortName: short,
    params: Array.isArray(params) ? params : [params],
    convertedType: raw.converted_type || undefined,
    convertedBitSize: num(raw.converted_bit_size),
    convertedArraySize: num(raw.converted_array_size),
    type: 'other',
  }
  if (/^PolynomialConversion$/i.test(short)) {
    conv.type = 'polynomial'
    conv.coefficients = conv.params.map(Number)
  } else if (/^SegmentedPolynomialConversion$/i.test(short)) {
    conv.type = 'segmented'
    conv.segments = conv.params
      .filter((s) => Array.isArray(s))
      .map(([lowerBound, coeffs]) => ({
        lowerBound: Number(lowerBound),
        coefficients: (Array.isArray(coeffs) ? coeffs : [coeffs ?? []])
          .flat()
          .map(Number),
      }))
  } else if (/^GenericConversion$/i.test(short)) {
    conv.type = 'generic'
    conv.code = textValue(
      Array.isArray(raw.params) ? raw.params[0] : raw.params,
    )
  }
  return conv
}

function normalizeStates(raw) {
  if (!raw || typeof raw !== 'object') return []
  return Object.entries(raw).map(([name, s]) => {
    s = s || {}
    const hz = s.hazardous
    return compact({
      name,
      value: plainValue(s.value),
      color: s.color ? String(s.color).toUpperCase() : undefined,
      // COSMOS stores the hazardous description (possibly "") as the value
      hazardous: hz !== undefined && hz !== null && hz !== false,
      hazardousDescription: hz && hz !== true ? optionalText(hz) : undefined,
      messagesDisabled: !!s.messages_disabled,
    })
  })
}

const LIMITS_META_KEYS = new Set([
  'enabled',
  'persistence_setting',
  'response',
  'state',
  'persistence_count',
])

function normalizeLimits(raw) {
  if (!raw || typeof raw !== 'object') return null
  const sets = []
  for (const [setName, v] of Object.entries(raw)) {
    if (LIMITS_META_KEYS.has(setName) || !v || typeof v !== 'object') continue
    if (v.change_type) {
      sets.push({
        name: setName,
        type: 'change',
        changeType: v.change_type,
        changeColor: v.change_color,
        sequenceStep: num(v.sequence_step),
      })
    } else {
      sets.push({
        name: setName,
        type: 'values',
        redLow: num(v.red_low),
        yellowLow: num(v.yellow_low),
        yellowHigh: num(v.yellow_high),
        redHigh: num(v.red_high),
        greenLow: num(v.green_low),
        greenHigh: num(v.green_high),
      })
    }
  }
  if (sets.length === 0) return null
  sets.sort((a, b) =>
    a.name === 'DEFAULT'
      ? -1
      : b.name === 'DEFAULT'
        ? 1
        : a.name.localeCompare(b.name),
  )
  return {
    enabled: !!raw.enabled,
    persistence: num(raw.persistence_setting),
    response: raw.response ? shortClassName(raw.response) : undefined,
    sets,
  }
}

/**
 * VARIABLE_BIT_SIZE: the item's size in bits is
 * lengthItem's value × bitsPerCount + offsetBits (Structure#recalculate_bit_offsets).
 */
function normalizeVariableBitSize(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  return {
    lengthItem: textValue(raw.length_item_name),
    bitsPerCount: num(raw.length_bits_per_count) ?? 8,
    offsetBits: num(raw.length_value_bit_offset) ?? 0,
  }
}

/** Drop undefined / false / empty-array keys so 100k items stay small in memory and cache. */
function compact(obj) {
  for (const k of Object.keys(obj)) {
    const v = obj[k]
    if (v === undefined || v === false || (Array.isArray(v) && v.length === 0))
      delete obj[k]
  }
  return obj
}

export function normalizeItem(raw, packet) {
  const dataType = String(raw.data_type || '').toUpperCase()
  const item = {
    kind: packet.kind,
    target: packet.target,
    packet: packet.name,
    name: textValue(raw.name),
    key: raw.key && raw.key !== raw.name ? raw.key : undefined,
    description: textValue(raw.description),
    isId: raw.id_value !== undefined && raw.id_value !== null,
    idValue: plainValue(raw.id_value),
    bitOffset: num(raw.bit_offset) ?? 0,
    bitSize: num(raw.bit_size) ?? 0,
    dataType,
    arraySize: num(raw.array_size),
    variableBitSize: normalizeVariableBitSize(raw.variable_bit_size),
    endianness: raw.endianness || undefined,
    overflow: raw.overflow || undefined,
    overlap: !!raw.overlap,
    hidden: !!raw.hidden,
    parentItem: raw.parent_item || undefined,
    derived: dataType === 'DERIVED',
    units: optionalText(raw.units),
    unitsFull: optionalText(raw.units_full),
    formatString: optionalText(raw.format_string),
    readConversion: normalizeConversion(raw.read_conversion) || undefined,
    writeConversion: normalizeConversion(raw.write_conversion) || undefined,
    states: normalizeStates(raw.states),
    limits: normalizeLimits(raw.limits) || undefined,
    obfuscate: !!raw.obfuscate,
    meta:
      raw.meta && Object.keys(raw.meta).length
        ? plainValue(raw.meta)
        : undefined,
  }
  if (packet.kind === 'cmd') {
    item.minimum = plainValue(raw.minimum)
    item.maximum = plainValue(raw.maximum)
    item.default = plainValue(raw.default)
    item.required = !!raw.required
  }
  const { default: def } = item
  compact(item)
  // [] and false are real defaults, not missing ones
  if (def !== undefined) item.default = def
  return item
}

/** Bits needed to hold the item, or null if it cannot be known statically. */
export function itemEndBit(item) {
  if (item.derived) return 0
  if (item.bitOffset < 0) return null
  const size = item.arraySize ?? item.bitSize
  if (size <= 0 || item.variableBitSize) return null
  return item.bitOffset + size
}

/** Packet size: { bits, variable } — variable when any item fills to the end or is relative to it. */
export function packetSize(items) {
  let bits = 0
  let variable = false
  for (const it of items) {
    if (it.derived) continue
    const end = itemEndBit(it)
    if (end === null) {
      variable = true
      if (it.bitOffset >= 0) bits = Math.max(bits, it.bitOffset)
    } else bits = Math.max(bits, end)
  }
  return { bits, bytes: Math.ceil(bits / 8), variable }
}

export function normalizePacket(raw, kind, targetName) {
  const packet = {
    kind,
    target: String(raw.target_name || targetName),
    name: textValue(raw.packet_name),
    description: textValue(raw.description),
    endianness: raw.endianness || undefined,
    hazardous: !!raw.hazardous,
    hazardousDescription: optionalText(raw.hazardous_description),
    hidden: !!raw.hidden,
    disabled: !!raw.disabled,
    virtual: !!raw.virtual,
    restricted: !!raw.restricted,
    catchall: !!raw.catchall,
    ignoreOverlap: !!raw.ignore_overlap,
    accessor: raw.accessor ? shortClassName(raw.accessor) : undefined,
    validator: raw.validator ? shortClassName(raw.validator) : undefined,
    screen: raw.screen ? plainValue(raw.screen) : undefined,
    relatedItems: Array.isArray(raw.related_items)
      ? plainValue(raw.related_items)
      : undefined,
    meta:
      raw.meta && Object.keys(raw.meta).length
        ? plainValue(raw.meta)
        : undefined,
  }
  const items = (raw.items || [])
    .filter((i) => i && typeof i === 'object')
    .map((i) => normalizeItem(i, packet))
  packet.items = items
  packet.itemCount = items.length
  packet.size = packetSize(items)
  packet.hasLimits = items.some((i) => i.limits)
  packet.hasHazardousStates = items.some(
    (i) => i.states && i.states.some((s) => s.hazardous),
  )
  compact(packet)
  packet.items = items
  return packet
}

/** Normalize a whole target's worth of get_all_cmds / get_all_tlm output. */
export function normalizeTarget(
  targetName,
  { cmd = [], tlm = [] },
  stamp = null,
) {
  return {
    name: targetName,
    stamp,
    cmd: (cmd || []).map((p) => normalizePacket(p, 'cmd', targetName)),
    tlm: (tlm || []).map((p) => normalizePacket(p, 'tlm', targetName)),
  }
}

/**
 * Version stamp for cache invalidation from the get_target hash.
 * `id` is a SHA256 of the target files (set at install), `updated_at` changes on
 * every model update; `plugin` includes the gem version.
 */
export function targetStamp(targetHash) {
  if (!targetHash || typeof targetHash !== 'object') return null
  const parts = [targetHash.id, targetHash.updated_at, targetHash.plugin]
    .filter((p) => p !== undefined && p !== null)
    .map(String)
  return parts.length ? parts.join('|') : null
}

export function itemPath(item) {
  return `${item.target} ${item.packet} ${item.name}`
}
export function packetPath(packet) {
  return `${packet.target} ${packet.name}`
}

/** Stable id used by search, URLs and selection. */
export function itemId(kind, target, packet, item) {
  return item === undefined || item === null
    ? `${kind}|${target}|${packet}`
    : `${kind}|${target}|${packet}|${item}`
}

export function parseId(id) {
  const [kind, target, packet, ...rest] = String(id).split('|')
  return {
    kind,
    target,
    packet,
    item: rest.length ? rest.join('|') : undefined,
  }
}
