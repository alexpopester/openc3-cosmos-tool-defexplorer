// Real COSMOS responses (tests/fixtures/captured/, made with tests/quirks/capture.rb
// from the QUIRKS target in tests/quirks/gen_quirks.mjs) through the tool's model.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { normalizeTarget, targetStamp } from '@/services/defs.js'
import { SearchEngine, buildDocs, emptyFilters } from '@/services/search.js'
import { fmtTypeSize, fmtValue } from '@/services/format.js'
import PacketView from '@/components/PacketView.vue'

/** Like OpenC3Api: integers too big for a double become BigInt, everything else stays. */
function parseLikeOpenC3Api(text) {
  return JSON.parse(text, (key, value, ctx) =>
    typeof value === 'number' &&
    !Number.isSafeInteger(value) &&
    ctx?.source &&
    /^-?\d+$/.test(ctx.source)
      ? BigInt(ctx.source)
      : value,
  )
}

const VERSIONS = ['7.4.1', '7.6.0']

describe.each(VERSIONS)('captured from COSMOS %s', (version) => {
  const raw = parseLikeOpenC3Api(
    readFileSync(
      new URL(`../fixtures/captured/quirks_${version}.json`, import.meta.url),
      'utf8',
    ),
  )
  const t = normalizeTarget(
    'QUIRKS',
    { cmd: raw.cmd, tlm: raw.tlm },
    targetStamp(raw.get_target),
  )
  const tlm = (n) => t.tlm.find((p) => p.name === n)
  const cmd = (n) => t.cmd.find((p) => p.name === n)
  const item = (p, n) => p.items.find((i) => i.name === n)

  it('reads the version stamp and ignored parameters', () => {
    expect(t.stamp).toMatch(/\|/)
    expect(raw.get_target.ignored_parameters).toEqual(['CCSDSVER', 'CCSDSTYPE'])
  })

  it('keeps COSMOS order, the order the tree and the packet table show', () => {
    const p = tlm('ORDERING')
    const names = p.items.map((i) => i.name)
    expect(names).toEqual(raw.tlm[0].items.map((i) => i.name))
    expect(names.slice(0, 4)).toEqual([
      'A_AT_0',
      'ADDED_LATER_AT_8',
      'WORD_AT_16',
      'BIT_15_OF_WORD',
    ])
    expect(names.slice(12, 14)).toEqual(['TAIL_MINUS_64', 'TAIL_MINUS_32'])
    expect(names.slice(-3)).toEqual([
      'DERIVED_FIRST',
      'MIDDLE_DERIVED',
      'LAST_DERIVED',
    ])
    const ctx = { packet: p, defaultText: PacketView.methods.defaultText }
    expect(PacketView.computed.rows.call(ctx).map((r) => r.name)).toEqual(names)
  })

  it('reads variable-size items', () => {
    const p = tlm('VARSIZE')
    expect(item(p, 'DATA1').variableBitSize).toEqual({
      lengthItem: 'LEN1',
      bitsPerCount: 8,
      offsetBits: 0,
    })
    expect(fmtTypeSize(item(p, 'ARR'))).toBe('UINT 8[ARR_LEN]')
  })

  it('reads extreme minimums, maximums and defaults', () => {
    const p = cmd('LIMITS_MINMAX')
    expect(item(p, 'U64').maximum).toBe('18446744073709551615')
    expect(item(p, 'U64').default).toBe('18446744073709551615')
    expect(item(p, 'I64').minimum).toBe('-9223372036854775808')
    expect(item(p, 'F64').minimum).toBe('-Infinity')
    expect(item(p, 'F64').maximum).toBe('Infinity')
    expect(fmtValue(item(p, 'BLK').default)).toBe('0xDEADBEEF')
    expect(item(p, 'STR').default).toBe("default with spaces and 'quotes'")
    expect(item(p, 'EMPTYSTR').default).toBe('')
    expect(item(p, 'REQ').required).toBe(true)
  })

  it('reads hazardous commands and states', () => {
    const p = cmd('HAZARD')
    expect(p.hazardous).toBe(true)
    expect(p.hazardousDescription).toBe(
      'This will fire the thruster – are you sure?',
    )
    const fire = item(p, 'MODE').states.find((s) => s.name === 'FIRE')
    expect(fire).toMatchObject({
      hazardous: true,
      hazardousDescription: 'Really fires',
    })
    expect(
      item(p, 'MODE').states.find((s) => s.name === 'EMPTY HAZARD').hazardous,
    ).toBe(true)
  })

  it('reads text with non-Latin-1 characters and awkward names', () => {
    const p = tlm('TEXT')
    expect(p.description).toContain('“curly quotes”, en–dash, Ω')
    expect(item(p, 'UNICODE').units).toBe('Ω')
    expect(item(p, 'P</5|\\>')).toBeTruthy()
    expect(item(p, 'LOWERCASE_ITEM')).toBeTruthy()
    expect(item(p, 'HTMLISH').description).toBe(
      "<script>alert('x')</script> <img src=x onerror=alert(1)>",
    )
    expect(tlm('PKT/SLASH|PIPE')).toBeTruthy()
  })

  it('reads every kind of conversion', () => {
    const p = tlm('CONVERSIONS')
    expect(item(p, 'POLY').readConversion.coefficients).toEqual([
      1.5, -2.25e-3, 3.0e-7, 0, -1e-12,
    ])
    expect(item(p, 'SEGPOLY').readConversion.segments).toHaveLength(3)
    expect(item(p, 'GENERIC').readConversion.code).toContain('v = value.to_f')
    expect(item(p, 'UNIX_TIME').readConversion.shortName).toBe(
      'UnixTimeConversion',
    )
  })

  it('reads limits sets and the limits response', () => {
    const { limits } = item(tlm('LIMITS'), 'TEMP1')
    expect(limits.sets.map((s) => s.name)).toEqual([
      'DEFAULT',
      'AAA_FIRST',
      'TVAC',
      'ZZZ_LAST',
    ])
    expect(limits.response).toBe('QuirksLimitsResponse')
  })

  it('indexes everything and finds awkward names by path', () => {
    const engine = new SearchEngine()
    engine.build('QUIRKS', buildDocs(t))
    const r = engine.search('QUIRKS TEXT P</5|\\>', emptyFilters())
    expect(r.exact).toBe(true)
    expect(r.results[0].name).toBe('P</5|\\>')
  })
})
