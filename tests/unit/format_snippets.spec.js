import { describe, it, expect } from 'vitest'
import {
  polynomialEquation,
  segmentedEquations,
  fmtValue,
  fmtTypeSize,
  fmtPacketSize,
  fmtVariableSize,
} from '@/services/format.js'
import {
  tlmSnippet,
  scriptString,
  waitCheckSnippet,
  cmdSnippet,
  itemPathSnippet,
  isHazardousCommand,
} from '@/services/snippets.js'
import { normalizePacket, normalizeTarget } from '@/services/defs.js'
import { demoTargets } from '../fixtures/demo.js'

const demo = demoTargets()
const inst = normalizeTarget('INST', demo.INST)
const ex = normalizeTarget('EXAMPLE', demo.EXAMPLE)
const INST_IGNORED = demo.INST.target.ignored_parameters
const pkt = (t, kind, name) => t[kind].find((p) => p.name === name)
const item = (p, name) => p.items.find((i) => i.name === name)

describe('polynomialEquation', () => {
  it('renders the design doc example', () => {
    expect(polynomialEquation([0.5, 0.01])).toBe('y = 0.5 + 0.01x')
  })
  it('renders negative terms with minus', () => {
    expect(polynomialEquation([-100, 0.00305])).toBe('y = -100 + 0.00305x')
    expect(polynomialEquation([1, -0.5])).toBe('y = 1 - 0.5x')
  })
  it('renders higher powers and drops zero terms', () => {
    expect(polynomialEquation([5, 0.002, 1e-7])).toBe('y = 5 + 0.002x + 1e-7x²')
    expect(polynomialEquation([0, 2])).toBe('y = 2x')
    expect(polynomialEquation([0, 1])).toBe('y = x')
    expect(polynomialEquation([0, 0])).toBe('y = 0')
  })
  it('trims float noise', () => {
    expect(polynomialEquation([0.1 + 0.2, 1])).toBe('y = 0.3 + x')
  })
  it('orders segments highest lower bound first', () => {
    const s = segmentedEquations([
      { lowerBound: 0, coefficients: [0, 0.001] },
      { lowerBound: 10000, coefficients: [5, 0.002] },
    ])
    expect(s[0]).toEqual({ when: 'x ≥ 10000', equation: 'y = 5 + 0.002x' })
  })
})

describe('format helpers', () => {
  it('formats values', () => {
    expect(fmtValue(null)).toBe('nil')
    expect(fmtValue({ binary: '0xDEAD' })).toBe('0xDEAD')
    expect(fmtValue({ json_class: 'Rational', raw: '1/3' })).toBe(
      '{"json_class":"Rational","raw":"1/3"}',
    )
    expect(fmtValue([1, 2])).toBe('[1, 2]')
  })
  it('formats type and size including arrays and derived', () => {
    const hs = pkt(inst, 'tlm', 'HEALTH_STATUS')
    expect(fmtTypeSize(item(hs, 'TEMP1'))).toBe('UINT 16')
    expect(fmtTypeSize(item(hs, 'ARY'))).toBe('UINT 8[10]')
    expect(fmtTypeSize(item(hs, 'TEMP1_MICRO'))).toBe('DERIVED → FLOAT 32')
  })
  it('formats packet size', () => {
    expect(fmtPacketSize({ bits: 16, bytes: 2, variable: false })).toBe(
      '2 bytes (16 bits)',
    )
    expect(fmtPacketSize({ bits: 16, bytes: 2, variable: true })).toBe(
      '≥ 2 bytes (16 bits), variable',
    )
  })
})

describe('telemetry snippets', () => {
  const hs = pkt(inst, 'tlm', 'HEALTH_STATUS')
  it('tlm() and item path', () => {
    expect(tlmSnippet(item(hs, 'TEMP1'))).toBe(
      'tlm("INST HEALTH_STATUS TEMP1")',
    )
    expect(itemPathSnippet(item(hs, 'TEMP1'))).toBe('INST HEALTH_STATUS TEMP1')
  })
  it('wait_check() template', () => {
    expect(waitCheckSnippet(item(hs, 'TEMP1'))).toBe(
      'wait_check("INST HEALTH_STATUS TEMP1 > 0", 10)',
    )
    expect(waitCheckSnippet(item(hs, 'GROUND1STATUS'))).toBe(
      `wait_check("INST HEALTH_STATUS GROUND1STATUS == 'CONNECTED'", 10)`,
    )
    expect(waitCheckSnippet(item(hs, 'PACKET_TIME'))).toBe(
      `wait_check("INST HEALTH_STATUS PACKET_TIME == ''", 10)`,
    )
  })
})

describe('command snippets', () => {
  it('uses defaults and state names, skips ignored/ID parameters', () => {
    const c = cmdSnippet(pkt(inst, 'cmd', 'COLLECT'), {
      ignoredParameters: INST_IGNORED,
    })
    expect(c).toBe(
      `cmd("INST COLLECT with TYPE 'NORMAL', DURATION 1.0, OPCODE 171, TEMP 0.0")`,
    )
  })
  it('handles commands without parameters', () => {
    expect(
      cmdSnippet(pkt(inst, 'cmd', 'ABORT'), {
        ignoredParameters: INST_IGNORED,
      }),
    ).toBe('cmd("INST ABORT")')
  })
  it('only uses cmd_no_hazardous_check when asked', () => {
    const clear = pkt(inst, 'cmd', 'CLEAR')
    expect(isHazardousCommand(clear)).toBe(true)
    expect(cmdSnippet(clear, { ignoredParameters: INST_IGNORED })).toBe(
      'cmd("INST CLEAR")',
    )
    expect(
      cmdSnippet(clear, {
        ignoredParameters: INST_IGNORED,
        noHazardousCheck: true,
      }),
    ).toBe('cmd_no_hazardous_check("INST CLEAR")')
  })
  it('formats strings, blocks and default state', () => {
    const c = cmdSnippet(pkt(inst, 'cmd', 'ASCIICMD'), {
      ignoredParameters: INST_IGNORED,
    })
    expect(c).toBe(
      `cmd("INST ASCIICMD with STRING 'NOOP', BINARY 0xDEADBEEF, ASCII '0xDEADBEEF'")`,
    )
  })
  it('includes REQUIRED parameters without defaults', () => {
    const c = cmdSnippet(pkt(inst, 'cmd', 'SET_PASSWORD'), {
      ignoredParameters: INST_IGNORED,
    })
    expect(c).toBe(
      `cmd("INST SET_PASSWORD with USERNAME '', PASSWORD_STR 'password string'")`,
    )
  })
  it('escapes quotes and keeps big integers exact', () => {
    const c = cmdSnippet(pkt(ex, 'cmd', 'START'), {
      ignoredParameters: ['LENGTH', 'ID'],
    })
    expect(c).toBe(
      `cmd("EXAMPLE START with VALUE 2.5, BIGINT 0, LABEL \\"COSMOS's\\"")`,
    )
    const sp = cmdSnippet(pkt(inst, 'cmd', 'SETPARAMS'), {
      ignoredParameters: INST_IGNORED,
    })
    expect(sp).toBe(
      'cmd("INST SETPARAMS with VALUE1 1, VALUE2 1, VALUE3 1, VALUE4 1, VALUE5 1, BIGINT 0")',
    )
  })
})

describe('array parameter snippets', () => {
  const arycmd = (array) =>
    normalizePacket(
      {
        packet_name: 'ARYCMD',
        items: [
          {
            name: 'ARRAY',
            data_type: 'UINT',
            bit_offset: 64,
            bit_size: 32,
            array_size: -8,
            ...array,
          },
        ],
      },
      'cmd',
      'INST',
    )
  it('copies an empty list default as a list', () => {
    expect(cmdSnippet(arycmd({ default: [] }))).toBe(
      'cmd("INST ARYCMD with ARRAY []")',
    )
  })
  it('copies a list when an array has no default', () => {
    expect(cmdSnippet(arycmd({ required: true, minimum: 1 }))).toBe(
      'cmd("INST ARYCMD with ARRAY []")',
    )
  })
  it('keeps the values of a non-empty list default', () => {
    expect(cmdSnippet(arycmd({ default: [1, 2] }))).toBe(
      'cmd("INST ARYCMD with ARRAY [1, 2]")',
    )
  })
})

describe('VARIABLE_BIT_SIZE items (QUIRKS VARSIZE, COSMOS 7.4.1)', () => {
  const raw = {
    target_name: 'QUIRKS',
    packet_name: 'VARSIZE',
    items: [
      { name: 'LEN1', bit_offset: 0, bit_size: 16, data_type: 'UINT' },
      {
        name: 'DATA1',
        bit_offset: 16,
        bit_size: 0,
        data_type: 'BLOCK',
        variable_bit_size: {
          length_bits_per_count: 8,
          length_value_bit_offset: 0,
          length_item_name: 'LEN1',
        },
      },
      {
        name: 'ARR',
        bit_offset: 48,
        bit_size: 8,
        array_size: 0,
        data_type: 'UINT',
        variable_bit_size: {
          length_bits_per_count: 1,
          length_value_bit_offset: 16,
          length_item_name: 'ARR_LEN',
        },
      },
    ],
  }
  const [, data, arr] = normalizePacket(raw, 'tlm', 'QUIRKS').items

  it('normalizes the COSMOS hash', () => {
    expect(data.variableBitSize).toEqual({
      lengthItem: 'LEN1',
      bitsPerCount: 8,
      offsetBits: 0,
    })
  })

  it('names the length item instead of "fills the packet"', () => {
    expect(fmtTypeSize(data)).toBe('BLOCK (LEN1)')
    expect(fmtTypeSize(arr)).toBe('UINT 8[ARR_LEN]')
    expect(fmtVariableSize(data.variableBitSize)).toBe('LEN1 × 8 bits')
    expect(fmtVariableSize(arr.variableBitSize)).toBe(
      'ARR_LEN × 1 bit + 16 bits',
    )
  })
})

describe('snippet string escaping (checked in Script Runner, COSMOS 7.4.1)', () => {
  it('escapes backslashes and double quotes the same way for Ruby and Python', () => {
    expect(scriptString('P</5|\\>')).toBe('"P</5|\\\\>"')
    expect(scriptString('say "hi"')).toBe('"say \\"hi\\""')
  })

  it('names an item with a backslash so COSMOS finds it', () => {
    const item = { target: 'QUIRKS', packet: 'TEXT', name: 'P</5|\\>' }
    // tlm("QUIRKS TEXT P</5|\>") asked COSMOS for 'P</5|>' and failed
    expect(tlmSnippet(item)).toBe('tlm("QUIRKS TEXT P</5|\\\\>")')
  })
})
