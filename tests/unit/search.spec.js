import { describe, it, expect, beforeAll } from 'vitest'
import {
  SearchEngine,
  buildDocs,
  emptyFilters,
  tokenize,
} from '@/services/search.js'
import { normalizeTarget } from '@/services/defs.js'
import { demoTargets } from '../fixtures/demo.js'

const demo = demoTargets()
const targets = Object.keys(demo).map((n) => normalizeTarget(n, demo[n]))
let engine
const f = (over = {}) => ({ ...emptyFilters(), ...over })

beforeAll(() => {
  engine = new SearchEngine()
  for (const t of targets) engine.build(t.name, buildDocs(t))
})

describe('tokenize', () => {
  it('splits names on _ and keeps the whole name', () => {
    expect(tokenize('BATT_VOLTAGE', 'name')).toEqual([
      'BATT',
      'VOLTAGE',
      'BATT_VOLTAGE',
    ])
    expect(tokenize('BATT_VOLTAGE', 'description')).toEqual(['BATT', 'VOLTAGE'])
  })
})

describe('SearchEngine', () => {
  it('finds every TEMP item in INST and INST2', () => {
    const { results } = engine.search('TEMP', f(), 1000)
    for (const tgt of ['INST', 'INST2'])
      for (const n of ['TEMP1', 'TEMP2', 'TEMP3', 'TEMP4'])
        expect(
          results.some(
            (r) =>
              r.target === tgt && r.packet === 'HEALTH_STATUS' && r.name === n,
          ),
        ).toBe(true)
  })

  it('ranks name matches above description-only matches', () => {
    const { results } = engine.search('TEMP', f(), 1000)
    const nameHit = (r) =>
      tokenize(r.name, 'name').some((t) => t.toUpperCase().startsWith('TEMP'))
    const firstDescOnly = results.findIndex((r) => !nameHit(r))
    const lastName = results.map(nameHit).lastIndexOf(true)
    expect(firstDescOnly === -1 || lastName < firstDescOnly).toBe(true)
  })

  it('ranks exact names, then shortest prefix matches (TEMP1 before TEMP1LOW)', () => {
    const names = engine
      .search('TEMP', f({ kinds: ['tlm'], targets: ['INST'] }))
      .results.map((r) => r.name)
    expect(names.slice(0, 4)).toEqual(['TEMP1', 'TEMP2', 'TEMP3', 'TEMP4'])
    expect(engine.search('TEMP', f()).results[0].name).toBe('TEMP') // exact name (COLLECT TEMP)
  })

  it('prefix matches (batt -> BATT_VOLTAGE)', () => {
    const names = engine.search('batt', f()).results.map((r) => r.name)
    expect(names[0]).toMatch(/^BATT/)
    expect(names).toContain('BATT_VOLTAGE')
  })

  it('matches a name part alone (VOLTAGE -> BATT_VOLTAGE)', () => {
    expect(engine.search('VOLTAGE', f()).results.map((r) => r.name)).toContain(
      'BATT_VOLTAGE',
    )
  })

  it('fuzzy matches 5+ character terms with one edit', () => {
    expect(engine.search('VOLTAGF', f()).results.map((r) => r.name)).toContain(
      'BATT_VOLTAGE',
    )
  })

  it('does not fuzzy match short terms', () => {
    expect(engine.search('TEMX', f()).results).toHaveLength(0)
  })

  it('treats a pasted TARGET PACKET ITEM as an exact lookup', () => {
    const r = engine.search('INST HEALTH_STATUS TEMP1', f())
    expect(r.exact).toBe(true)
    expect(r.results[0]).toMatchObject({
      target: 'INST',
      packet: 'HEALTH_STATUS',
      name: 'TEMP1',
      exact: true,
    })
    expect(
      engine.search('inst health_status temp1', f()).results[0].exact,
    ).toBe(true)
  })

  it('finds packets by name', () => {
    const r = engine.search('HEALTH_STATUS', f())
    expect(
      r.results.some(
        (x) => x.docType === 'packet' && x.packet === 'HEALTH_STATUS',
      ),
    ).toBe(true)
  })

  it('searches descriptions, units and state names', () => {
    expect(
      engine.search('quaternion', f()).results.map((r) => r.name),
    ).toContain('Q1')
    expect(engine.search('CELSIUS', f()).results.map((r) => r.name)).toContain(
      'TEMP1',
    )
    expect(
      engine.search('UNAVAILABLE', f()).results.map((r) => r.name),
    ).toContain('GROUND1STATUS')
  })

  it('narrows with multiple terms (AND)', () => {
    const r = engine.search('ground status', f()).results.map((r) => r.name)
    expect(r).toContain('GROUND1STATUS')
    expect(r).not.toContain('TEMP1')
  })

  it('filters by kind, target, flags and data type', () => {
    const cmdOnly = engine.search('TEMP', f({ kinds: ['cmd'] })).results
    expect(cmdOnly.length).toBeGreaterThan(0)
    expect(cmdOnly.every((r) => r.kind === 'cmd')).toBe(true)

    const inst2 = engine.search('TEMP', f({ targets: ['INST2'] })).results
    expect(inst2.every((r) => r.target === 'INST2')).toBe(true)

    const lim = engine.search('TEMP', f({ flags: ['hasLimits'] })).results
    expect(lim.length).toBeGreaterThan(0)
    expect(lim.every((r) => r.flags.includes('hasLimits'))).toBe(true)

    const floats = engine.search('TEMP', f({ dataTypes: ['FLOAT'] })).results
    expect(floats.every((r) => r.dataType === 'FLOAT')).toBe(true)
    expect(floats.map((r) => r.name)).toContain('TEMP2')
  })

  it('hides hidden packets unless asked', () => {
    expect(engine.search('Count of hidden commands', f()).results).toHaveLength(
      0,
    )
    expect(
      engine.search('Count of hidden commands', f({ showHidden: true })).results
        .length,
    ).toBeGreaterThan(0)
  })

  it('lists everything matching filters when the query is empty', () => {
    const r = engine.search('', f({ flags: ['hazardous'], kinds: ['cmd'] }))
    expect(r.results.length).toBeGreaterThan(0)
    expect(r.results.every((x) => x.flags.includes('hazardous'))).toBe(true)
    expect(engine.search('', f()).results).toHaveLength(0)
  })

  it('lists filter matches in tree order, not alphabetically', () => {
    // Tree order: targets by name, then commands before telemetry, packets in
    // COSMOS order, each packet's items in COSMOS (layout) order
    const treeOrder = []
    for (const t of [...targets].sort((a, b) => (a.name < b.name ? -1 : 1)))
      for (const kind of ['cmd', 'tlm'])
        for (const p of t[kind].filter((p) => !(p.hidden || p.disabled)))
          for (const it of p.items)
            if (it.limits) treeOrder.push(`${t.name} ${p.name} ${it.name}`)
    const listed = engine
      .search('', f({ flags: ['hasLimits'] }), 1000)
      .results.map((r) => `${r.target} ${r.packet} ${r.name}`)
    expect(listed).toEqual(treeOrder)
    // the fixtures' limits items are not alphabetical, so this checks something
    expect([...treeOrder].sort()).not.toEqual(treeOrder)
  })

  it('keeps tree order after the index is restored from the cache', () => {
    const fresh = new SearchEngine()
    for (const t of targets) fresh.load(t.name, engine.serialize(t.name))
    const a = engine.search('', f({ flags: ['hasStates'] }), 1000).results
    const b = fresh.search('', f({ flags: ['hasStates'] }), 1000).results
    expect(b.map((r) => r.id)).toEqual(a.map((r) => r.id))
  })

  it('round-trips through the serialized index', () => {
    const t = targets[0]
    const built = new SearchEngine()
    built.build(t.name, buildDocs(t))
    const json = built.serialize(t.name)
    const e2 = new SearchEngine()
    e2.load(t.name, json)
    const a = e2
      .search('TEMP', f({ targets: [t.name] }))
      .results.map((r) => r.id)
    const b = engine
      .search('TEMP', f({ targets: [t.name] }))
      .results.map((r) => r.id)
    expect(a).toEqual(b)
  })

  it('removes a target', () => {
    const e = new SearchEngine()
    for (const t of targets) e.build(t.name, buildDocs(t))
    e.remove('INST')
    expect(
      e.search('TEMP1', f()).results.some((r) => r.target === 'INST'),
    ).toBe(false)
  })

  it('results are structured-cloneable (cross the worker boundary)', () => {
    expect(() =>
      structuredClone(engine.search('INST HEALTH_STATUS TEMP1', f())),
    ).not.toThrow()
  })
})
