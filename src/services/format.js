/* Display helpers shared by the detail pane, packet view and tests. */

/** Format a coefficient without float noise: 0.1+0.2 style artifacts trimmed to 12 significant digits. */
export function fmtNum(n) {
  if (typeof n !== 'number') return String(n)
  if (!Number.isFinite(n)) return String(n)
  if (Number.isInteger(n)) return String(n)
  return String(Number(n.toPrecision(12)))
}

const SUPERSCRIPT = {
  0: '⁰',
  1: '¹',
  2: '²',
  3: '³',
  4: '⁴',
  5: '⁵',
  6: '⁶',
  7: '⁷',
  8: '⁸',
  9: '⁹',
}
function sup(n) {
  return String(n)
    .split('')
    .map((d) => SUPERSCRIPT[d] ?? d)
    .join('')
}

/**
 * Polynomial coefficients [c0, c1, c2...] -> "y = -100 + 0.00305x".
 * Zero terms are dropped, negative terms are written with " - ".
 */
export function polynomialEquation(coeffs, x = 'x') {
  const terms = []
  coeffs.forEach((c, power) => {
    if (c === 0 || c === undefined || Number.isNaN(c)) return
    const abs = Math.abs(c)
    let body
    if (power === 0) body = fmtNum(abs)
    else {
      const coef = abs === 1 ? '' : fmtNum(abs)
      body = coef + x + (power > 1 ? sup(power) : '')
    }
    terms.push({ neg: c < 0, body })
  })
  if (terms.length === 0) return 'y = 0'
  let out = 'y = ' + (terms[0].neg ? '-' : '') + terms[0].body
  for (const t of terms.slice(1)) out += (t.neg ? ' - ' : ' + ') + t.body
  return out
}

export function segmentedEquations(segments) {
  // COSMOS applies the segment with the highest lower bound <= x
  return [...segments]
    .sort((a, b) => b.lowerBound - a.lowerBound)
    .map((s) => ({
      when: `x ≥ ${fmtNum(s.lowerBound)}`,
      equation: polynomialEquation(s.coefficients),
    }))
}

/** Value as it would appear in a definition / UI. */
export function fmtValue(v) {
  if (v === undefined) return ''
  if (v === null) return 'nil'
  if (typeof v === 'object' && v.binary) return v.binary
  if (Array.isArray(v)) return '[' + v.map(fmtValue).join(', ') + ']'
  if (typeof v === 'number') return fmtNum(v)
  // An encoding defs.js doesn't know yet: show it rather than "[object Object]"
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export function fmtTypeSize(item) {
  if (item.derived) {
    const c = item.readConversion
    if (c && c.convertedType)
      return `DERIVED → ${c.convertedType}${c.convertedBitSize ? ' ' + c.convertedBitSize : ''}`
    return 'DERIVED'
  }
  const v = item.variableBitSize
  if (v) {
    // Sized at run time by another item, so 0 here doesn't mean "fills the packet"
    return item.arraySize !== undefined
      ? `${item.dataType} ${item.bitSize}[${v.lengthItem}]`
      : `${item.dataType} (${v.lengthItem})`
  }
  let s = `${item.dataType} ${item.bitSize}`
  if (item.arraySize !== undefined) {
    const n =
      item.bitSize > 0 && item.arraySize > 0
        ? item.arraySize / item.bitSize
        : null
    s += item.arraySize <= 0 ? '[ ] (fills packet)' : `[${n ?? '?'}]`
  }
  return s
}

/** "LEN × 8 bits", "+ 16 bits" when the length value has an offset. */
export function fmtVariableSize(v) {
  if (!v) return ''
  const unit = v.bitsPerCount === 1 ? 'bit' : 'bits'
  let s = `${v.lengthItem} × ${v.bitsPerCount} ${unit}`
  if (v.offsetBits) s += ` + ${v.offsetBits} bits`
  return s
}

export function fmtOffset(item) {
  if (item.derived) return '—'
  return String(item.bitOffset)
}

export function fmtEndianness(e) {
  if (!e) return ''
  return e === 'BIG_ENDIAN'
    ? 'Big endian'
    : e === 'LITTLE_ENDIAN'
      ? 'Little endian'
      : e
}

export function fmtPacketSize(size) {
  if (!size) return ''
  const b = `${size.bytes} byte${size.bytes === 1 ? '' : 's'} (${size.bits} bits)`
  return size.variable ? `≥ ${b}, variable` : b
}

export function firstLine(s) {
  if (!s) return ''
  const i = s.indexOf('\n')
  return i === -1 ? s : s.slice(0, i)
}

/** COSMOS state colors -> theme color names. */
export function stateColor(color) {
  switch ((color || '').toUpperCase()) {
    case 'GREEN':
      return 'openc3-green'
    case 'YELLOW':
      return 'openc3-yellow'
    case 'RED':
      return 'openc3-red'
    case 'BLUE':
      return 'openc3-blue'
    case 'PURPLE':
      return 'openc3-purple'
    case 'BLACK':
      return 'openc3-black'
    case 'WHITE':
      return 'openc3-white'
    default:
      return undefined
  }
}
