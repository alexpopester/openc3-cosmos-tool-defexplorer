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

  it.each([
    ['a missing item', [item('A'), null], 'read', 'tlm T P (item number 2'],
    [
      'an odd conversion',
      [
        item('A'),
        item('B', {
          read_conversion: {
            class: 'SegmentedPolynomialConversion',
            params: [[0, 5]],
          },
        }),
      ],
      'read',
      'tlm T P B',
    ],
    ['a non-text description', [item('A', { description: 5 })], 'index', 'A'],
    ['a repeated name', [item('A'), item('A')], 'index', 'tlm T P A'],
  ])('names the definition for %s', async (_, items, step, where) => {
    const { problem } = await load({ tlm: async () => [packet('P', items)] })
    expect(problem.list[0].step).toBe(step)
    expect(problem.list[0].where).toContain(where)
    expect(problem.list[0].error).not.toContain('[at ')
  })

  it('a definition error mentioning "permission" is not taken for a denial', async () => {
    const { store } = await load({
      tlm: async () => [packet('PERMISSION', [item('A'), item('A')])],
    })
    expect(store.state.status.T).toBe('error')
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
