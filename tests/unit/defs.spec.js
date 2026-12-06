import { describe, it, expect } from 'vitest'
import {
  normalizeItem,
  normalizePacket,
  normalizeTarget,
  targetStamp,
  shortClassName,
  plainValue,
  packetSize,
  parseId,
  itemId,
} from '@/services/defs.js'
import { demoTargets } from '../fixtures/demo.js'

const demo = demoTargets()
const inst = normalizeTarget('INST', demo.INST, targetStamp(demo.INST.target))
const hs = inst.tlm.find((p) => p.name === 'HEALTH_STATUS')
const item = (name, p = hs) => p.items.find((i) => i.name === name)

describe('normalizePacket (telemetry)', () => {
  it('keeps packet identity and description', () => {
    expect(hs.kind).toBe('tlm')
    expect(hs.target).toBe('INST')
    expect(hs.description).toBe('Health and status from the INST target')
    expect(hs.endianness).toBe('BIG_ENDIAN')
    expect(hs.itemCount).toBe(hs.items.length)
  })

  it('maps layout fields', () => {
    const t1 = item('TEMP1')
    expect(t1).toMatchObject({
      bitOffset: 176,
      bitSize: 16,
      dataType: 'UINT',
      endianness: 'BIG_ENDIAN',
    })
    const ary = item('ARY')
    expect(ary.arraySize).toBe(80)
    expect(item('CCSDSSEQCNT').overflow).toBe('TRUNCATE')
  })

  it('maps ID items', () => {
    const apid = item('CCSDSAPID')
    expect(apid.isId).toBe(true)
    expect(apid.idValue).toBe(1)
    expect(item('TEMP1').isId).toBeUndefined()
  })

  it('maps units, format and polynomial conversions', () => {
    const t1 = item('TEMP1')
    expect(t1.units).toBe('C')
    expect(t1.unitsFull).toBe('CELSIUS')
    expect(t1.formatString).toBe('%0.3f')
    expect(t1.readConversion).toMatchObject({
      type: 'polynomial',
      shortName: 'PolynomialConversion',
      coefficients: [-100, 0.00305],
    })
    expect(t1.writeConversion.coefficients).toEqual([32768.885246, 327.86885])
  })

  it('maps every limits set with DEFAULT first, persistence and response class', () => {
    const l = item('TEMP1').limits
    expect(l.enabled).toBe(true)
    expect(l.persistence).toBe(1)
    expect(l.response).toBe('ExampleLimitsResponse')
    expect(l.sets.map((s) => s.name)).toEqual(['DEFAULT', 'TVAC'])
    expect(l.sets[0]).toMatchObject({
      redLow: -80,
      yellowLow: -70,
      yellowHigh: 60,
      redHigh: 80,
      greenLow: -20,
      greenHigh: 20,
    })
    expect(l.sets[1].greenLow).toBeUndefined()
  })

  it('maps change-type limits (SEQUENCE / CHANGE / STATIC)', () => {
    const l = item('CCSDSSEQCNT').limits
    expect(l.sets[0]).toMatchObject({
      type: 'change',
      changeType: 'SEQUENCE',
      changeColor: 'RED',
      sequenceStep: 1,
    })
  })

  it('has no limits for items with an empty limits hash', () => {
    expect(item('COLLECTS').limits).toBeUndefined()
  })

  it('maps states with colors and the ANY catch-all value', () => {
    expect(item('GROUND1STATUS').states).toEqual([
      { name: 'CONNECTED', value: 1, color: 'GREEN' },
      { name: 'UNAVAILABLE', value: 0, color: 'YELLOW' },
    ])
    expect(
      item('COLLECT_TYPE').states.find((s) => s.name === 'ERROR').value,
    ).toBe('ANY')
  })

  it('maps derived items and generic conversion code', () => {
    const micro = item('TEMP1_MICRO')
    expect(micro.derived).toBe(true)
    expect(micro.readConversion.type).toBe('generic')
    expect(micro.readConversion.code).toContain("packet.read('TEMP1')")
    expect(micro.readConversion.convertedType).toBe('FLOAT')
    const pt = item('PACKET_TIME')
    expect(pt.readConversion.shortName).toBe('UnixTimeConversion')
    expect(pt.readConversion.params).toEqual(['TIMESEC', 'TIMEUS'])
  })

  it('computes packet size; variable when an item fills the packet', () => {
    expect(hs.size.variable).toBe(false)
    expect(hs.size.bits).toBeGreaterThan(0)
    const image = inst.tlm.find((p) => p.name === 'IMAGE')
    expect(image.size.variable).toBe(true)
    expect(item('BYTES', image).overlap).toBe(true)
  })

  it('flags hidden packets', () => {
    expect(inst.tlm.find((p) => p.name === 'HIDDEN').hidden).toBe(true)
    expect(hs.hidden).toBeUndefined()
  })
})

describe('normalizePacket (commands)', () => {
  const collect = inst.cmd.find((p) => p.name === 'COLLECT')
  const p = (name, pkt = collect) => pkt.items.find((i) => i.name === name)

  it('maps min/max/default/required', () => {
    expect(p('DURATION')).toMatchObject({ minimum: 0, maximum: 10, default: 1 })
    expect(p('TYPE').required).toBe(true)
    expect(p('DURATION').required).toBeUndefined()
  })

  it('maps hazardous states and their descriptions', () => {
    const special = p('TYPE').states.find((s) => s.name === 'SPECIAL')
    expect(special.hazardous).toBe(true)
    expect(special.hazardousDescription).toBeUndefined()
    const ascii = inst.cmd.find((x) => x.name === 'ASCIICMD')
    const fire = p('STRING', ascii).states.find((s) => s.name === 'FIRE LASER')
    expect(fire.hazardousDescription).toBe('WARNING Laser will be fired!')
    expect(ascii.hasHazardousStates).toBe(true)
  })

  it('maps hazardous packets', () => {
    const clear = inst.cmd.find((x) => x.name === 'CLEAR')
    expect(clear.hazardous).toBe(true)
    expect(clear.hazardousDescription).toBe(
      'Clearing counters may lose valuable information.',
    )
  })

  it('turns BigInt values into strings and binary strings into hex', () => {
    const sp = inst.cmd.find((x) => x.name === 'SETPARAMS')
    expect(p('BIGINT', sp).maximum).toBe('18446744073709551615')
    const ascii = inst.cmd.find((x) => x.name === 'ASCIICMD')
    expect(p('BINARY', ascii).default).toEqual({ binary: '0xDEADBEEF' })
  })

  it('keeps negative offsets (defined from the end of the packet)', () => {
    const ary = inst.cmd.find((x) => x.name === 'ARYCMD')
    expect(p('CRC', ary).bitOffset).toBe(-8)
    expect(ary.size.variable).toBe(true)
  })

  it('maps validator and restricted', () => {
    expect(collect.validator).toBe('InstCmdValidator')
    expect(inst.cmd.find((x) => x.name === 'SLRPNLDEPLOY').restricted).toBe(
      true,
    )
  })
})

describe('missing optional fields', () => {
  it('normalizes a minimal item without throwing', () => {
    const pkt = { kind: 'tlm', target: 'T', name: 'P' }
    const i = normalizeItem(
      { name: 'X', bit_offset: 0, bit_size: 8, data_type: 'UINT' },
      pkt,
    )
    expect(i).toMatchObject({
      name: 'X',
      bitOffset: 0,
      bitSize: 8,
      dataType: 'UINT',
      description: '',
    })
    expect(i.states).toBeUndefined()
    expect(i.limits).toBeUndefined()
    expect(i.readConversion).toBeUndefined()
  })

  it('normalizes a minimal packet', () => {
    const p = normalizePacket({ packet_name: 'P' }, 'cmd', 'T')
    expect(p).toMatchObject({
      kind: 'cmd',
      target: 'T',
      name: 'P',
      items: [],
      itemCount: 0,
      description: '',
    })
  })

  it('handles a null conversion params and unknown conversion class', () => {
    const i = normalizeItem(
      {
        name: 'Y',
        bit_offset: 0,
        bit_size: 8,
        data_type: 'UINT',
        read_conversion: { class: 'Foo::Custom' },
      },
      { kind: 'tlm', target: 'T', name: 'P' },
    )
    expect(i.readConversion).toMatchObject({
      type: 'other',
      shortName: 'Custom',
      params: [],
    })
  })
})

describe('helpers', () => {
  it('shortClassName handles Ruby, Python and to_s forms', () => {
    expect(shortClassName('OpenC3::PolynomialConversion')).toBe(
      'PolynomialConversion',
    )
    expect(
      shortClassName(
        'openc3.conversions.polynomial_conversion.PolynomialConversion',
      ),
    ).toBe('PolynomialConversion')
    expect(shortClassName('#<ExampleLimitsResponse:0x00007f>')).toBe(
      'ExampleLimitsResponse',
    )
  })

  it('targetStamp combines id, updated_at and plugin', () => {
    expect(targetStamp({ id: 'abc', updated_at: 5, plugin: 'p.gem' })).toBe(
      'abc|5|p.gem',
    )
    expect(targetStamp({})).toBeNull()
    expect(targetStamp(null)).toBeNull()
  })

  it('plainValue unwraps Ruby Infinity and NaN (COSMOS 7.4.1 get_cmd)', () => {
    const raw = {
      target_name: 'QUIRKS',
      packet_name: 'LIMITS_MINMAX',
      items: [
        {
          name: 'F64',
          bit_offset: 128,
          bit_size: 64,
          data_type: 'FLOAT',
          default: -0.0,
          minimum: { json_class: 'Float', raw: '-Infinity' },
          maximum: { json_class: 'Float', raw: 'Infinity' },
        },
      ],
    }
    const [it] = normalizePacket(raw, 'cmd', 'QUIRKS').items
    expect(it.minimum).toBe('-Infinity')
    expect(it.maximum).toBe('Infinity')
    expect(plainValue({ json_class: 'Float', raw: 'NaN' })).toBe('NaN')
  })

  it('plainValue converts nested bigint', () => {
    expect(plainValue({ a: [1n, 2] })).toEqual({ a: ['1', 2] })
  })

  it('packetSize ignores derived items', () => {
    expect(
      packetSize([
        { derived: true, bitOffset: 0, bitSize: 0 },
        { bitOffset: 0, bitSize: 16 },
      ]),
    ).toEqual({
      bits: 16,
      bytes: 2,
      variable: false,
    })
  })

  it('ids round-trip, including item names with "|"', () => {
    expect(parseId(itemId('tlm', 'INST', 'PARAMS', 'P</5|\\>'))).toEqual({
      kind: 'tlm',
      target: 'INST',
      packet: 'PARAMS',
      item: 'P</5|\\>',
    })
    expect(parseId(itemId('cmd', 'INST', 'COLLECT'))).toEqual({
      kind: 'cmd',
      target: 'INST',
      packet: 'COLLECT',
      item: undefined,
    })
  })
})

describe('values seen on a live COSMOS 7.4.1 install', () => {
  it('names Python conversions given as file paths', () => {
    expect(shortClassName('openc3/conversions/unix_time_conversion.py')).toBe(
      'UnixTimeConversion',
    )
    expect(shortClassName('block_conversion.py')).toBe('BlockConversion')
    // Existing class-name forms are unchanged
    expect(shortClassName('OpenC3::UnixTimeConversion')).toBe(
      'UnixTimeConversion',
    )
    expect(
      shortClassName('openc3.conversions.unix_time.UnixTimeConversion'),
    ).toBe('UnixTimeConversion')
  })

  it('recognizes a Python polynomial conversion given as a file path', () => {
    const i = normalizeItem(
      {
        name: 'T',
        data_type: 'UINT',
        read_conversion: {
          class: 'openc3/conversions/polynomial_conversion.py',
          params: [1, 2],
        },
      },
      { kind: 'tlm', target: 'T', name: 'P' },
    )
    expect(i.readConversion).toMatchObject({
      type: 'polynomial',
      coefficients: [1, 2],
    })
  })

  it('keeps falsy and empty parameter defaults', () => {
    const p = { kind: 'cmd', target: 'T', name: 'P' }
    for (const value of [[], false, 0, '']) {
      const i = normalizeItem(
        { name: 'A', data_type: 'UINT', default: value },
        p,
      )
      expect(i.default).toEqual(value)
    }
  })
})
