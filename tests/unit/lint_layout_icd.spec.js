import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { normalizeTarget, normalizePacket } from '@/services/defs.js'
import {
  lintTarget,
  lintPacket,
  itemIssues,
  worstSeverity,
} from '@/services/lint.js'
import { packetLayout, assignLanes } from '@/services/layout.js'
import { toCsv, toMarkdown, icdRows, exportName } from '@/services/icd.js'
import { SearchEngine, buildDocs, emptyFilters } from '@/services/search.js'

// Real COSMOS 7.4.1 responses for the QUIRKS target (see tests/quirks/)
const raw = JSON.parse(
  readFileSync(
    new URL('../fixtures/captured/quirks_7.4.1.json', import.meta.url),
    'utf8',
  ),
  (k, v, ctx) =>
    typeof v === 'number' &&
    !Number.isSafeInteger(v) &&
    /^-?\d+$/.test(ctx?.source || '')
      ? BigInt(ctx.source)
      : v,
)
const quirks = () =>
  normalizeTarget('QUIRKS', { cmd: raw.cmd, tlm: raw.tlm }, 'stamp')

const pkt = (name, items, extra = {}) =>
  normalizePacket(
    {
      target_name: 'T',
      packet_name: name,
      items: items.map(
        ([n, bit_offset, bit_size, data_type = 'UINT', more = {}]) => ({
          name: n,
          bit_offset,
          bit_size,
          data_type,
          ...more,
        }),
      ),
      ...extra,
    },
    extra.kind || 'tlm',
    'T',
  )
const codes = (p) => (p.issues || []).map((i) => i.code)

describe('definition problems on real COSMOS data (QUIRKS, 7.4.1)', () => {
  const t = quirks()
  lintTarget(t)
  const tlm = (n) => t.tlm.find((p) => p.name === n)
  const cmd = (n) => t.cmd.find((p) => p.name === n)

  it('finds the default that broke build_cmd in Script Runner', () => {
    const [issue] = itemIssues(cmd('LIMITS_MINMAX'), 'STR')
    expect(issue).toMatchObject({ severity: 'error', code: 'default-too-long' })
    expect(issue.message).toContain('32 bytes but the field holds 16')
  })

  it('reports the same overlap COSMOS logs at install, and only that one', () => {
    // COSMOS: "Bit definition overlap at bit offset -64 for packet QUIRKS ORDERING
    // items TAIL_MINUS_64 and ADDED_LATER_APPEND"
    const overlaps = tlm('ORDERING').issues.filter((i) => i.code === 'overlap')
    expect(overlaps.map((i) => i.items)).toEqual([
      ['TAIL_MINUS_64', 'ADDED_LATER_APPEND'],
    ])
  })

  it('honours IGNORE_OVERLAP', () => {
    expect(codes(tlm('IDS'))).not.toContain('overlap')
  })

  it('warns about telemetry without ID items next to packets that have them', () => {
    expect(codes(tlm('ORDERING'))).toContain('no-id')
    expect(codes(tlm('IDS'))).not.toContain('no-id')
  })

  it('notes the gap a DELETE_ITEM left', () => {
    const gap = tlm('DELETES').issues.find((i) => i.code === 'gap')
    expect(gap).toMatchObject({ severity: 'info' })
    expect(gap.message).toContain('bits 16–31')
  })

  it('finds nothing wrong with the clean packets', () => {
    expect(worstSeverity(cmd('HAZARD').issues)).not.toBe('error')
    expect(codes(cmd('NOOP'))).toEqual([])
  })

  it('lets search list packets and items with problems', () => {
    const engine = new SearchEngine()
    engine.build('QUIRKS', buildDocs(t))
    const r = engine.search(
      '',
      { ...emptyFilters(), flags: ['hasProblems'] },
      1000,
    )
    const names = r.results.map((x) => `${x.packet} ${x.name}`)
    expect(names).toContain('LIMITS_MINMAX STR')
    expect(names).toContain('ORDERING ORDERING') // packet-level: no ID items
    expect(names).toContain('ORDERING TAIL_MINUS_64')
    expect(names).not.toContain('NOOP NOOP')
  })
})

describe('identification problems', () => {
  const id = (v) => ({ id_value: v })
  it('flags two packets with the same ID values', () => {
    const t = {
      cmd: [],
      tlm: [
        pkt('A', [
          ['APID', 0, 16, 'UINT', id(5)],
          ['X', 16, 16],
        ]),
        pkt('B', [
          ['APID', 0, 16, 'UINT', id(5)],
          ['Y', 16, 16],
        ]),
        pkt('C', [
          ['APID', 0, 16, 'UINT', id(6)],
          ['Z', 16, 16],
        ]),
      ],
    }
    lintTarget(t)
    expect(t.tlm[0].issues[0]).toMatchObject({
      severity: 'error',
      code: 'id-duplicate',
    })
    expect(t.tlm[0].issues[0].message).toContain('Same ID values as B')
    expect(codes(t.tlm[2])).not.toContain('id-duplicate')
  })

  it('flags a packet whose IDs are a superset of another packet', () => {
    const t = {
      cmd: [],
      tlm: [
        pkt('GENERAL', [['APID', 0, 16, 'UINT', id(5)]]),
        pkt('SPECIFIC', [
          ['APID', 0, 16, 'UINT', id(5)],
          ['SUB', 16, 8, 'UINT', id(2)],
        ]),
      ],
    }
    lintTarget(t)
    expect(codes(t.tlm[1])).toContain('id-shadowed')
    expect(codes(t.tlm[0])).not.toContain('id-shadowed')
  })

  it('stays quiet when no packet in the target has ID items (the interface names them)', () => {
    const t = {
      cmd: [],
      tlm: [pkt('A', [['X', 0, 8]]), pkt('B', [['Y', 0, 8]])],
    }
    lintTarget(t)
    expect(codes(t.tlm[0])).not.toContain('no-id')
  })

  it('ignores virtual packets and lone packets', () => {
    const t = {
      cmd: [],
      tlm: [
        pkt('ONLY', [['X', 0, 8]]),
        pkt('V', [['X', 0, 8]], { virtual: true }),
      ],
    }
    lintTarget(t)
    expect(codes(t.tlm[0])).not.toContain('no-id')
  })
})

describe('command parameter problems', () => {
  it('flags a default outside the range and a range the bits cannot hold', () => {
    const p = pkt(
      'C',
      [
        [
          'A',
          0,
          8,
          'UINT',
          { minimum: 0, maximum: 10, default: 20, description: 'a' },
        ],
        [
          'B',
          8,
          8,
          'UINT',
          { minimum: 0, maximum: 1000, default: 1, description: 'b' },
        ],
      ],
      { kind: 'cmd' },
    )
    lintPacket(p)
    expect(itemIssues(p, 'A')[0].code).toBe('default-out-of-range')
    expect(itemIssues(p, 'B')[0]).toMatchObject({
      code: 'range-exceeds-type',
      severity: 'warning',
    })
    expect(itemIssues(p, 'B')[0].message).toContain('maximum 1000')
  })
})

describe('layout map', () => {
  const t = quirks()
  const ordering = t.tlm.find((p) => p.name === 'ORDERING')

  it('puts overlapping items in separate lanes and keeps the rest in lane 0', () => {
    const { head } = packetLayout(ordering)
    const cell = (name) =>
      head.rows.flatMap((r) => r.cells).find((c) => c.seg.name === name)
    expect(cell('WORD_AT_16').seg.lane).not.toBe(
      cell('BIT_15_OF_WORD').seg.lane,
    )
    expect(cell('B_AT_32').seg.lane).toBe(0)
    expect(head.variable).toBe(true) // FILL_TO_TAIL runs to the end
  })

  it('lays out items placed from the end separately and lists derived items', () => {
    const { tail, derived } = packetLayout(ordering)
    expect(tail.depth).toBe(64)
    expect(tail.rows.flatMap((r) => r.cells.map((c) => c.seg.name))).toEqual(
      expect.arrayContaining(['TAIL_MINUS_64', 'TAIL_MINUS_32']),
    )
    expect(derived.map((d) => d.name)).toContain('DERIVED_FIRST')
  })

  it('collapses the rows of a big block into one', () => {
    const p = pkt('BIG', [
      ['HDR', 0, 32],
      ['DATA', 32, 32 * 100, 'BLOCK'],
      ['CRC', 32 * 101, 32],
    ])
    const { head } = packetLayout(p)
    expect(head.rows.length).toBeLessThan(10)
    const collapsed = head.rows.find((r) => r.collapsed)
    expect(collapsed.cells[0].seg.name).toBe('DATA')
    expect(collapsed.collapsed.rows).toBeGreaterThan(90)
  })

  it('marks unused bits', () => {
    const p = pkt('GAPPY', [
      ['A', 0, 8],
      ['B', 16, 8],
    ])
    expect(packetLayout(p).head.rows[0].gaps[0]).toEqual({ from: 8, to: 16 })
  })

  it('assignLanes reuses a lane once it is free', () => {
    const segs = [
      { start: 0, end: 16 },
      { start: 0, end: 8 },
      { start: 16, end: 24 },
    ]
    expect(assignLanes(segs)).toBe(2)
    expect(segs[2].lane).toBe(0)
  })
})

describe('ICD export', () => {
  const t = quirks()
  lintTarget(t)
  const text = t.tlm.find((p) => p.name === 'TEXT')
  const minmax = t.cmd.find((p) => p.name === 'LIMITS_MINMAX')

  it('writes CSV that Excel opens correctly', () => {
    const csv = toCsv([text])
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('"P</5|\\>"'.slice(1, -1)) // no quoting needed for this one
    // Commas, quotes and newlines are quoted; formulas are defused
    expect(csv).toContain(
      '"a | b || c ${x} %s %d {{mustache}}"'.replace(/^"|"$/g, ''),
    )
    const lines = csv.split('\r\n')
    expect(lines[0]).toContain('Item,Bit offset,Byte,Bit size')
    expect(lines[0]).not.toContain('Default') // telemetry only
  })

  it('guards against spreadsheet formulas', () => {
    const p = pkt('F', [
      ['X', 0, 8, 'UINT', { description: '=HYPERLINK("x")' }],
    ])
    expect(toCsv([p])).toContain(`"'=HYPERLINK(""x"")"`)
  })

  it('includes command ranges, defaults and problems', () => {
    const { headers, rows } = icdRows([minmax])
    const row = rows.find((r) => r[headers.indexOf('Item')] === 'U64')
    expect(row[headers.indexOf('Maximum')]).toBe('18446744073709551615')
    const str = rows.find((r) => r[headers.indexOf('Item')] === 'STR')
    expect(str[headers.indexOf('Problems')]).toContain('32 bytes')
  })

  it('writes Markdown with pipes and HTML escaped', () => {
    const md = toMarkdown([text])
    expect(md).toContain('## QUIRKS TEXT (telemetry)')
    expect(md).toContain('P&lt;/5\\|\\\\>')
    expect(md).not.toContain('<script>')
  })

  it('makes safe file names', () => {
    expect(exportName(['QUIRKS', 'PKT/SLASH|PIPE'], 'csv')).toBe(
      'QUIRKS_PKT-SLASH-PIPE.csv',
    )
  })
})
