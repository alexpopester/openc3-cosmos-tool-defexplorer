/*
 * Script snippets in COSMOS scripting syntax (same in Ruby and Python):
 *   tlm("TGT PKT ITEM")
 *   wait_check("TGT PKT ITEM > 0", 10)
 *   cmd("TGT CMD with PARAM1 'STATE', PARAM2 1.0")
 * Hazardous commands only ever copy as cmd_no_hazardous_check(...) when the
 * caller explicitly asks for it (opts.noHazardousCheck).
 */
import { itemPath, packetPath } from './defs.js'
import { fmtNum } from './format.js'

const NUMERIC = new Set(['INT', 'UINT', 'FLOAT'])

/**
 * A double-quoted Ruby / Python string literal. Both read \\ and \" the same
 * way; an unescaped backslash would be dropped (Ruby "P</5|\>" is "P</5|>",
 * checked in Script Runner on COSMOS 7.4.1).
 */
export function scriptString(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
}

export function itemPathSnippet(item) {
  return itemPath(item)
}

export function tlmSnippet(item) {
  return `tlm(${scriptString(itemPath(item))})`
}

export function waitCheckSnippet(item, timeout = 10) {
  const states = item.states || []
  let comparison
  if (states.length) comparison = `== ${quote(states[0].name)}`
  else if (isStringType(item)) comparison = `== ''`
  else comparison = '> 0'
  return `wait_check(${scriptString(`${itemPath(item)} ${comparison}`)}, ${timeout})`
}

function isStringType(item) {
  const t = item.derived ? item.readConversion?.convertedType : item.dataType
  return t === 'STRING' || t === 'BLOCK'
}

/**
 * Quote a string value for the COSMOS command string parser. Single quotes
 * unless the value contains one, then double quotes (escaped to \" by
 * cmdSnippet since the whole command is itself a double-quoted string).
 */
function quote(s) {
  const str = String(s)
  if (!str.includes("'")) return `'${str}'`
  if (!str.includes('"')) return `"${str}"`
  return `'${str.replace(/'/g, "\\'")}'`
}

function valuesEqual(a, b) {
  if (a === b) return true
  if (a === null || a === undefined || b === null || b === undefined)
    return false
  if (typeof a === 'object' && a.binary && typeof b === 'object' && b.binary)
    return a.binary === b.binary
  // Numeric compare handles bigint-as-string vs number
  const na = Number(a)
  const nb = Number(b)
  return (
    !Number.isNaN(na) &&
    !Number.isNaN(nb) &&
    na === nb &&
    typeof a !== 'object' &&
    typeof b !== 'object'
  )
}

/** Value literal for a parameter inside a cmd() string. */
export function paramValueLiteral(param) {
  const states = param.states || []
  const def = param.default
  if (states.length) {
    const match = states.find((s) => valuesEqual(s.value, def))
    const pick = match || states.find((s) => !s.hazardous) || states[0]
    return quote(pick.name)
  }
  if (def !== undefined && def !== null) return literal(param, def)
  // COSMOS only accepts a list for an array parameter
  if (param.arraySize !== undefined) return '[]'
  // REQUIRED with no default: pick a value that is at least in range
  if (NUMERIC.has(param.dataType)) {
    const min = param.minimum
    return literal(param, min !== undefined && min !== null ? min : 0)
  }
  return "''"
}

function literal(param, v) {
  if (Array.isArray(v))
    return (
      '[' +
      v.map((e) => literal({ ...param, arraySize: undefined }, e)).join(', ') +
      ']'
    )
  if (typeof v === 'object' && v && v.binary) return v.binary
  if (param.dataType === 'BLOCK')
    return typeof v === 'string' && /^0x[0-9a-f]*$/i.test(v) ? v : quote(v)
  if (param.dataType === 'STRING') return quote(v)
  if (param.dataType === 'FLOAT') {
    const n = Number(v)
    if (Number.isFinite(n)) return Number.isInteger(n) ? `${n}.0` : fmtNum(n)
    return String(v)
  }
  if (NUMERIC.has(param.dataType)) return String(v)
  return typeof v === 'number' ? fmtNum(v) : quote(v)
}

/**
 * Parameters worth listing in a cmd() snippet: everything except derived,
 * ID parameters and the target's IGNORE_PARAMETERs (headers COSMOS fills in).
 * REQUIRED parameters are always included.
 */
export function snippetParams(packet, ignored = []) {
  const ign = new Set(ignored)
  return (packet.items || []).filter((p) => {
    if (p.derived) return false
    if (p.required) return true
    if (p.isId) return false
    if (ign.has(p.name)) return false
    return true
  })
}

export function cmdSnippet(packet, opts = {}) {
  const fn = opts.noHazardousCheck ? 'cmd_no_hazardous_check' : 'cmd'
  const params = snippetParams(packet, opts.ignoredParameters)
  const body = params.map((p) => `${p.name} ${paramValueLiteral(p)}`).join(', ')
  const s = body ? `${packetPath(packet)} with ${body}` : packetPath(packet)
  return `${fn}(${scriptString(s)})`
}

/** True when sending with defaults could trigger a hazardous prompt. */
export function isHazardousCommand(packet) {
  return !!(packet.hazardous || packet.hasHazardousStates)
}
