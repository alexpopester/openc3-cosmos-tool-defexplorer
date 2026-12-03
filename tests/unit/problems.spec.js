import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { describeProblem, problemReport } from '@/services/problems.js'
import { DefinitionStore } from '@/services/loader.js'
import { createSearchClient } from '@/services/searchClient.js'

const item = (name, x = {}) => ({
  name,
  bit_offset: 0,
  bit_size: 8,
  data_type: 'UINT',
  ...x,
})
const packet = (name, items) => ({ target_name: 'T', packet_name: name, items })
const noResponse = () =>
  Object.assign(new Error('Request error, no response received'), {
    name: 'Request error',
  })

async function load({ cmd = async () => [], tlm, info }) {
  const search = await createSearchClient({ forceLocal: true, indexedDB: null })
  const api = {
    getTargetNames: async () => ['T'],
    getTarget: info || (async () => ({ id: '1' })),
    getAllCmds: cmd,
    getAllTlm: tlm,
  }
  const store = new DefinitionStore({ api, search })
  await store.init()
  return { store, api, problem: store.state.problems.T }
}

const fail = (e) => async () => {
  throw e
}

describe('describeProblem', () => {
  it('tells a 60 s timeout from a lost connection', () => {
    const p = (ms) => describeProblem({ step: 'tlm', error: noResponse(), ms })
    expect(p(60012).reason).toContain('longer than 60 seconds')
    expect(p(3000).reason).toContain('connection was lost')
    expect(p(60012).request).toBe('get_all_tlm')
  })

  it('cuts very long errors short', () => {
    const error = new Error('x'.repeat(50000))
    const p = describeProblem({ step: 'cmd', error, ms: 1 })
    expect(p.error.length).toBeLessThan(1100)
  })
})

describe('why a target failed', () => {
  it('reports a failed request and what still loaded', async () => {
    const { store, problem } = await load({
      cmd: async () => [packet('C', [item('A')])],
      tlm: fail(noResponse()),
    })
    expect(store.state.status.T).toBe('error')
    expect(problem.list).toHaveLength(1)
    expect(problem.list[0]).toMatchObject({ step: 'tlm' })
    expect(problem.loaded).toContain('1 command and 0 telemetry packets')
  })

  it('reports both requests when both fail', async () => {
    const { problem } = await load({
      cmd: fail(new Error('boom one')),
      tlm: fail(noResponse()),
    })
    expect(problem.list.map((p) => p.step).sort()).toEqual(['cmd', 'tlm'])
    expect(problem.loaded).toContain('Nothing')
  })

  it('a timeout is not hidden by a denial on the other half', async () => {
    const { store, problem } = await load({
      cmd: fail(new Error('User not authorized')),
      tlm: fail(noResponse()),
    })
    expect(store.state.status.T).toBe('error')
    expect(problem.list.map((p) => p.step)).toEqual(['tlm'])
  })

  it('denied on both halves is still just denied', async () => {
    const e = new Error('User not authorized')
    const { store, problem } = await load({ cmd: fail(e), tlm: fail(e) })
    expect(store.state.status.T).toBe('denied')
    expect(problem).toBeUndefined()
  })

  it('reports a failed get_target', async () => {
    const { problem } = await load({
      info: fail(noResponse()),
      tlm: async () => [],
    })
    expect(problem.list[0].request).toBe('get_target')
  })

  it('names the packet that could not be read', async () => {
    const { problem } = await load({ tlm: async () => [packet('P', 5)] })
    expect(problem.list[0].step).toBe('read')
    expect(problem.list[0].where).toBe('tlm T P')
  })

  it('names the item, and is not taken for a denial, when search fails', async () => {
    const bad = item('PERMISSION', { states: { X: {} } })
    const search = await createSearchClient({
      forceLocal: true,
      indexedDB: null,
    })
    search.commit = async () => {
      throw new Error('permission.x is not a function [at cmd|T|A/B|C]')
    }
    const store = new DefinitionStore({
      api: {
        getTargetNames: async () => ['T'],
        getTarget: async () => ({ id: '1' }),
        getAllCmds: async () => [],
        getAllTlm: async () => [packet('P', [bad])],
      },
      search,
    })
    await store.init()
    expect(store.state.status.T).toBe('error')
    const [p] = store.state.problems.T.list
    expect(p).toMatchObject({ step: 'index', where: 'cmd T A/B C' })
    expect(p.error).not.toContain('[at ')
  })

  it('retry clears the problem once it works', async () => {
    const { store, api } = await load({ tlm: fail(noResponse()) })
    api.getAllTlm = async () => [packet('P', [item('A')])]
    await store.retry('T')
    expect(store.state.status.T).toBe('loaded')
    expect(store.state.problems.T).toBeUndefined()
  })

  it('the copied report holds everything needed', async () => {
    const { problem } = await load({ tlm: fail(noResponse()) })
    const text = problemReport('T', problem)
    for (const s of ['Target: T', 'get_all_tlm', 'Time:', 'no response'])
      expect(text).toContain(s)
  })
})

// COSMOS sends text with characters outside Latin-1 this way (io/json_rpc.rb)
const raw = (bytes) => ({ json_class: 'String', raw: [...bytes] })
const utf8 = (s) => raw(new TextEncoder().encode(s))

describe('unusual definitions still load', () => {
  it.each([
    [
      'special characters',
      { description: utf8('path – “abs” Ω') },
      'path – “abs” Ω',
    ],
    [
      'Windows-1252 text',
      { description: raw([100, 111, 110, 0x92, 116]) },
      'don’t',
    ],
    ['a number', { description: 5 }, '5'],
    ['an object', { description: { a: 1 } }, '{"a":1}'],
    ['a list', { description: ['one', 'two'] }, 'one\ntwo'],
    ['null', { description: null }, ''],
  ])('description given as %s', async (_, fields, text) => {
    const { store } = await load({
      cmd: async () => [packet('COMMAND/SWDL', [item('F', fields)])],
      tlm: async () => [],
    })
    expect(store.state.errors.T).toBeUndefined()
    expect(store.state.status.T).toBe('loaded')
    const it0 = store.getItem('cmd', 'T', 'COMMAND/SWDL', 'F')
    expect(it0.description).toBe(text)
  })

  it('special characters in packets, units and states, and search finds them', async () => {
    const { store } = await load({
      tlm: async () => [
        {
          ...packet('P', [
            item('R', {
              units: utf8('kΩ'),
              format_string: utf8('%d Ω'),
              states: { GO: { value: 1, hazardous: utf8('don’t') } },
            }),
          ]),
          description: utf8('Über – resistance'),
          hazardous_description: utf8('a – b'),
        },
      ],
    })
    expect(store.state.status.T).toBe('loaded')
    const p = store.getPacket('tlm', 'T', 'P')
    expect(p.description).toBe('Über – resistance')
    expect(p.hazardousDescription).toBe('a – b')
    expect(p.items[0].units).toBe('kΩ')
    expect(p.items[0].states[0].hazardousDescription).toBe('don’t')
    const { results } = await store.search.search('resistance')
    expect(results.length).toBeGreaterThan(0)
  })

  it.each([
    ['a missing item', [item('A'), null]],
    ['a repeated name', [item('A'), item('A')]],
    [
      'a segment with one coefficient',
      [
        item('A', {
          read_conversion: {
            class: 'SegmentedPolynomialConversion',
            params: [[0, 5]],
          },
        }),
      ],
    ],
  ])('%s', async (_, items) => {
    const { store } = await load({ tlm: async () => [packet('P', items)] })
    expect(store.state.errors.T).toBeUndefined()
    expect(store.state.status.T).toBe('loaded')
  })
})
