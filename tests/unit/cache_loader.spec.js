import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { describe, it, expect, beforeEach } from 'vitest'
import { DefinitionCache, cacheKey, CACHE_VERSION } from '@/services/cache.js'
import {
  DefinitionStore,
  RECHECK_INTERVAL_MS,
  pool,
  limiter,
} from '@/services/loader.js'
import { DefinitionApi, READ_METHODS } from '@/services/api.js'
import { createSearchClient } from '@/services/searchClient.js'
import { MockBackend } from '../../dev/shims/js-common-services.js'

describe('DefinitionCache', () => {
  let idb
  beforeEach(() => {
    idb = new IDBFactory()
  })

  it('keys by scope, user and target', () => {
    expect(cacheKey('DEFAULT', 'alice', 'INST')).toBe('DEFAULT|alice|INST')
    expect(cacheKey(null, null, 'INST')).toBe('DEFAULT|anonymous|INST')
  })

  it('stores and returns entries when the stamp matches', async () => {
    const c = await new DefinitionCache({
      scope: 'DEFAULT',
      user: 'alice',
      indexedDB: idb,
    }).open()
    expect(c.mode).toBe('indexeddb')
    await c.put('INST', 's1', { name: 'INST' }, '{}')
    expect((await c.get('INST', 's1')).defs).toEqual({ name: 'INST' })
    expect(await c.get('INST', 's2')).toBeNull()
    expect((await c.get('INST', 's1')).v).toBe(CACHE_VERSION)
  })

  it('does not block a logout wipe from another page, and stays out of it', async () => {
    const c = await new DefinitionCache({
      user: 'alice',
      indexedDB: idb,
    }).open()
    await c.put('INST', 's1', { name: 'INST' }, '{}')
    // What deleteCacheDatabase() does on pagehide while the worker holds the DB open
    const outcome = await new Promise((resolve) => {
      const r = idb.deleteDatabase('openc3-defexplorer')
      r.onsuccess = () => resolve('deleted')
      r.onblocked = () => resolve('blocked')
    })
    expect(outcome).toBe('deleted')
    expect(await c.get('INST', 's1')).toBeNull()
    // A save still in flight after logout must not write the definitions back
    await c.put('INST', 's2', { name: 'INST' }, '{}')
    expect(await c.get('INST', 's2')).toBeNull()
    expect((await idb.databases()).map((d) => d.name)).not.toContain(
      'openc3-defexplorer',
    )
  })

  it('closes the database between operations', async () => {
    const c = await new DefinitionCache({
      user: 'alice',
      indexedDB: idb,
    }).open()
    await c.put('INST', 's1', { name: 'INST' }, '{}')
    // An upgrade request is blocked by any open connection; none should be open
    const outcome = await new Promise((resolve) => {
      const r = idb.open('openc3-defexplorer', 2)
      r.onsuccess = () => {
        r.result.close()
        resolve('opened')
      }
      r.onblocked = () => resolve('blocked')
    })
    expect(outcome).toBe('opened')
  })

  it('isolates users and purges other users', async () => {
    const a = await new DefinitionCache({
      user: 'alice',
      indexedDB: idb,
    }).open()
    const b = await new DefinitionCache({ user: 'bob', indexedDB: idb }).open()
    await a.put('INST', 's1', { who: 'alice' }, '{}')
    expect(await b.get('INST', 's1')).toBeNull()
    await b.purgeOtherUsers()
    expect(await a.get('INST', 's1')).toBeNull()
  })

  it('clear() only removes this scope+user', async () => {
    const a = await new DefinitionCache({
      user: 'alice',
      indexedDB: idb,
    }).open()
    const b = await new DefinitionCache({ user: 'bob', indexedDB: idb }).open()
    await a.put('INST', 's', {}, '{}')
    await b.put('INST', 's', {}, '{}')
    await a.clear()
    expect(await a.get('INST', 's')).toBeNull()
    expect(await b.get('INST', 's')).not.toBeNull()
  })

  it('falls back to memory when IndexedDB is unavailable or broken', async () => {
    const none = await new DefinitionCache({ indexedDB: null }).open()
    expect(none.mode).toBe('memory')
    const broken = await new DefinitionCache({
      indexedDB: {
        open() {
          throw new Error('SecurityError')
        },
      },
    }).open()
    expect(broken.mode).toBe('memory')
    await broken.put('X', 's', { ok: 1 }, '{}')
    expect((await broken.get('X', 's')).defs).toEqual({ ok: 1 })
  })
})

describe('DefinitionApi', () => {
  it('only exposes read methods', () => {
    expect(READ_METHODS).toEqual([
      'get_target_names',
      'get_target',
      'get_all_tlm',
      'get_all_cmds',
      'get_tlm',
      'get_cmd',
      'get_all_tlm_names',
      'get_all_cmd_names',
    ])
    const api = new DefinitionApi({ exec: () => null })
    expect(() => api._call('cmd', [])).toThrow(/not a read method/)
  })
})

describe('pool', () => {
  it('never runs more than the limit at once', async () => {
    let inFlight = 0
    let max = 0
    await pool([...Array(20).keys()], 4, async () => {
      inFlight++
      max = Math.max(max, inFlight)
      await new Promise((r) => setTimeout(r, 2))
      inFlight--
    })
    expect(max).toBe(4)
  })
})

describe('limiter', () => {
  it('never runs more than the limit at once and passes results through', async () => {
    const run = limiter(3)
    let inFlight = 0
    let max = 0
    const results = await Promise.all(
      [...Array(12).keys()].map((i) =>
        run(async () => {
          inFlight++
          max = Math.max(max, inFlight)
          await new Promise((r) => setTimeout(r, 2))
          inFlight--
          return i * 2
        }),
      ),
    )
    expect(max).toBe(3)
    expect(results).toEqual([...Array(12).keys()].map((i) => i * 2))
    await expect(run(() => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(await run(() => 'still works')).toBe('still works')
  })
})

async function makeStore(
  backend,
  {
    idb = new IDBFactory(),
    user = 'alice',
    clock,
    perPacketMin,
    packetRequests,
  } = {},
) {
  const search = await createSearchClient({ forceLocal: true, indexedDB: idb })
  const t = clock || { now: 1_000_000 }
  const store = new DefinitionStore({
    api: new DefinitionApi(backend),
    search,
    scope: 'DEFAULT',
    user,
    now: () => t.now,
    ...(perPacketMin !== undefined && { perPacketMin }),
    ...(packetRequests !== undefined && { packetRequests }),
  })
  return { store, search, clock: t, idb }
}

const methodCount = (backend, m) =>
  backend.calls.filter((c) => c.method === m).length

describe('DefinitionStore', () => {
  it('loads every target with both commands and telemetry', async () => {
    const backend = new MockBackend()
    const { store, search } = await makeStore(backend)
    await store.init()
    expect(store.state.targetNames).toEqual(['EXAMPLE', 'INST', 'INST2'])
    expect(Object.values(store.state.status).every((s) => s === 'loaded')).toBe(
      true,
    )
    expect(
      store.getPacket('tlm', 'INST', 'HEALTH_STATUS').items.length,
    ).toBeGreaterThan(10)
    expect(store.getItem('cmd', 'INST', 'COLLECT', 'TYPE').required).toBe(true)
    expect(store.ignoredParameters('INST')).toContain('CCSDSVER')
    const r = await search.search('TEMP1', {
      kinds: ['cmd', 'tlm'],
      targets: [],
      flags: [],
      dataTypes: [],
      showHidden: false,
    })
    expect(r.results.length).toBeGreaterThan(0)
    expect(store.state.itemCount).toBeGreaterThan(100)
  })

  it('keeps no more than 4 targets loading at once', async () => {
    const backend = new MockBackend()
    for (let i = 0; i < 10; i++)
      backend.addTarget(`T${i}`, {
        ...backend.targets.EXAMPLE,
        target: { ...backend.targets.EXAMPLE.target, name: `T${i}` },
      })
    let inFlight = 0
    let max = 0
    const exec = backend.exec.bind(backend)
    backend.exec = async (m, p) => {
      if (m !== 'get_all_tlm') return exec(m, p)
      inFlight++
      max = Math.max(max, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      try {
        return await exec(m, p)
      } finally {
        inFlight--
      }
    }
    const { store } = await makeStore(backend)
    await store.init()
    expect(max).toBeLessThanOrEqual(4)
    expect(max).toBeGreaterThan(1)
  })

  it('serves a second open from the cache without fetching definitions', async () => {
    const backend = new MockBackend()
    const idb = new IDBFactory()
    const first = await makeStore(backend, { idb })
    await first.store.init()
    const fetched = methodCount(backend, 'get_all_tlm')
    const second = await makeStore(backend, { idb })
    await second.store.init()
    expect(methodCount(backend, 'get_all_tlm')).toBe(fetched)
    expect(
      Object.values(second.store.state.status).every((s) => s === 'cached'),
    ).toBe(true)
    const r = await second.search.search('INST HEALTH_STATUS TEMP1', {
      kinds: ['tlm'],
      targets: [],
      flags: [],
      dataTypes: [],
      showHidden: false,
    })
    expect(r.exact).toBe(true)
  })

  it('reloads only a changed target on recheck, throttled to once a minute', async () => {
    const backend = new MockBackend()
    const { store, clock } = await makeStore(backend)
    await store.init()
    backend.bumpTarget('INST', (t) => {
      t.tlm[0].description = 'Updated description'
    })
    clock.now += 1000
    expect(await store.recheck()).toBe(false) // throttled
    clock.now += RECHECK_INTERVAL_MS
    const before = methodCount(backend, 'get_all_tlm')
    expect(await store.recheck()).toBe(true)
    expect(methodCount(backend, 'get_all_tlm')).toBe(before + 1)
    expect(
      backend.calls.filter((c) => c.method === 'get_all_tlm').at(-1).params[0],
    ).toBe('INST')
    expect(store.getTarget('INST').tlm[0].description).toBe(
      'Updated description',
    )
  })

  it('picks up added and removed targets on recheck', async () => {
    const backend = new MockBackend()
    const { store, clock, search } = await makeStore(backend)
    await store.init()
    backend.removeTarget('EXAMPLE')
    clock.now += RECHECK_INTERVAL_MS + 1
    await store.recheck()
    expect(store.state.targetNames).not.toContain('EXAMPLE')
    expect(store.getTarget('EXAMPLE')).toBeUndefined()
    const r = await search.search('BATT', {
      kinds: ['cmd', 'tlm'],
      targets: [],
      flags: [],
      dataTypes: [],
      showHidden: false,
    })
    expect(r.results).toHaveLength(0)
  })

  it('hides targets the user is not authorized for (Enterprise)', async () => {
    const backend = new MockBackend({ denied: ['INST2'] })
    const { store, search } = await makeStore(backend)
    await store.init()
    expect(store.getTarget('INST2')).toBeUndefined()
    expect(store.state.status.INST2).toBe('denied')
    const r = await search.search('TEMP1', {
      kinds: ['cmd', 'tlm'],
      targets: [],
      flags: [],
      dataTypes: [],
      showHidden: false,
    })
    expect(r.results.some((x) => x.target === 'INST2')).toBe(false)
  })

  it('refresh() clears the cache and refetches', async () => {
    const backend = new MockBackend()
    const { store } = await makeStore(backend)
    await store.init()
    const before = methodCount(backend, 'get_all_cmds')
    await store.refresh()
    expect(methodCount(backend, 'get_all_cmds')).toBe(before + 3)
  })

  it('fetches a single packet for a deep link before its target loads', async () => {
    const backend = new MockBackend()
    const { store } = await makeStore(backend)
    const p = await store.ensurePacket('tlm', 'INST', 'ADCS')
    expect(p.items.map((i) => i.name)).toContain('Q1')
    expect(methodCount(backend, 'get_tlm')).toBe(1)
  })

  it('never calls anything but read methods', async () => {
    const backend = new MockBackend()
    const { store, clock } = await makeStore(backend)
    await store.init()
    clock.now += RECHECK_INTERVAL_MS + 1
    await store.recheck()
    await store.ensurePacket('cmd', 'INST', 'COLLECT')
    await store.refresh()
    expect(backend.calls.every((c) => READ_METHODS.includes(c.method))).toBe(
      true,
    )
  })
})

describe('big targets, fetched packet by packet', () => {
  const strip = (t) => JSON.stringify({ cmd: t.cmd, tlm: t.tlm })

  it('gives the same definitions as get_all_*, hidden packets included', async () => {
    const whole = await makeStore(new MockBackend())
    await whole.store.init()
    const backend = new MockBackend()
    const split = await makeStore(backend, { perPacketMin: 0 })
    await split.store.init()
    expect(methodCount(backend, 'get_all_tlm')).toBe(0)
    expect(methodCount(backend, 'get_all_cmds')).toBe(0)
    expect(methodCount(backend, 'get_tlm')).toBeGreaterThan(10)
    for (const n of ['EXAMPLE', 'INST', 'INST2']) {
      expect(split.store.state.status[n]).toBe('loaded')
      expect(strip(split.store.getTarget(n))).toBe(
        strip(whole.store.getTarget(n)),
      )
    }
    expect(split.store.getPacket('tlm', 'INST2', 'HIDDEN')).toBeTruthy()
  })

  it('keeps per-packet requests under the limit across all targets', async () => {
    const backend = new MockBackend()
    let inFlight = 0
    let max = 0
    const exec = backend.exec.bind(backend)
    backend.exec = async (m, p, kw) => {
      if (m !== 'get_tlm' && m !== 'get_cmd') return exec(m, p, kw)
      inFlight++
      max = Math.max(max, inFlight)
      await new Promise((r) => setTimeout(r, 2))
      try {
        return await exec(m, p, kw)
      } finally {
        inFlight--
      }
    }
    const { store } = await makeStore(backend, {
      perPacketMin: 0,
      packetRequests: 3,
    })
    await store.init()
    expect(max).toBe(3)
    expect(store.state.status.INST).toBe('loaded')
  })

  it('names the packet and request when one packet fails, and keeps the other half', async () => {
    const backend = new MockBackend()
    const exec = backend.exec.bind(backend)
    backend.exec = async (m, p, kw) => {
      if (m === 'get_tlm' && p[0] === 'INST' && p[1] === 'HEALTH_STATUS')
        throw new Error('Network Error')
      return exec(m, p, kw)
    }
    const { store } = await makeStore(backend, { perPacketMin: 0 })
    await store.init()
    expect(store.state.status.INST).toBe('error')
    const [problem] = store.state.problems.INST.list
    expect(problem.request).toBe('get_tlm')
    expect(problem.where).toBe('tlm INST HEALTH_STATUS')
    expect(store.getTarget('INST').cmd.length).toBeGreaterThan(0)
    expect(store.getTarget('INST').tlm).toHaveLength(0)
  })

  it('skips a packet removed after the names were listed', async () => {
    const backend = new MockBackend()
    const exec = backend.exec.bind(backend)
    backend.exec = async (m, p, kw) => {
      if (m === 'get_tlm' && p[1] === 'ADCS')
        throw new Error("Packet 'INST ADCS' does not exist")
      return exec(m, p, kw)
    }
    const { store } = await makeStore(backend, { perPacketMin: 0 })
    await store.init()
    expect(store.state.status.INST).toBe('loaded')
    expect(store.getPacket('tlm', 'INST', 'ADCS')).toBeNull()
    expect(store.getPacket('tlm', 'INST', 'HEALTH_STATUS')).toBeTruthy()
  })

  it('falls back to get_all_* when COSMOS returns no names', async () => {
    // get_all_*_names returns [] instead of raising for some server errors
    const backend = new MockBackend()
    const exec = backend.exec.bind(backend)
    backend.exec = async (m, p, kw) =>
      /^get_all_\w+_names$/.test(m) ? [] : exec(m, p, kw)
    const { store } = await makeStore(backend, { perPacketMin: 0 })
    await store.init()
    expect(methodCount(backend, 'get_all_tlm')).toBe(3)
    expect(store.state.status.INST).toBe('loaded')
  })

  it('still hides a target the user is not authorized for', async () => {
    const backend = new MockBackend({ denied: ['INST2'] })
    const { store } = await makeStore(backend, { perPacketMin: 0 })
    await store.init()
    expect(store.state.status.INST2).toBe('denied')
    expect(store.getTarget('INST2')).toBeUndefined()
  })
})

describe('when only one half of a target loads', () => {
  function failing(method, message) {
    const backend = new MockBackend()
    const exec = backend.exec.bind(backend)
    backend.fail = true
    backend.exec = async (m, p) => {
      const res = await exec(m, p)
      if (backend.fail && m === method && p[0] === 'INST')
        throw new Error(message)
      return res
    }
    return backend
  }

  it.each([
    ['get_all_cmds', 'cmd', 'tlm'],
    ['get_all_tlm', 'tlm', 'cmd'],
  ])(
    'a failed %s shows an error, keeps the other half, and is not cached',
    async (method, missing, kept) => {
      const backend = failing(method, 'Network Error')
      const idb = new IDBFactory()
      const first = await makeStore(backend, { idb })
      await first.store.init()
      expect(first.store.state.status.INST).toBe('error')
      expect(first.store.state.errors.INST).toContain('Network Error')
      expect(first.store.getTarget('INST')[missing]).toHaveLength(0)
      expect(first.store.getTarget('INST')[kept].length).toBeGreaterThan(0)

      backend.fail = false
      const second = await makeStore(backend, { idb })
      await second.store.init()
      expect(second.store.state.status.INST).toBe('loaded')
      expect(second.store.state.status.INST2).toBe('cached')
      expect(second.store.getTarget('INST')[missing].length).toBeGreaterThan(0)
    },
  )

  it('retries on the next recheck even though the stamp is unchanged', async () => {
    const backend = failing('get_all_cmds', 'Network Error')
    const { store, clock } = await makeStore(backend)
    await store.init()
    backend.fail = false
    clock.now += RECHECK_INTERVAL_MS + 1
    expect(await store.recheck()).toBe(true)
    expect(store.state.status.INST).toBe('loaded')
    expect(store.state.errors.INST).toBeUndefined()
    expect(store.getTarget('INST').cmd.length).toBeGreaterThan(0)
  })

  it('a role limited to one half is not an error, but is not cached', async () => {
    const backend = failing('get_all_cmds', 'User is not authorized')
    const idb = new IDBFactory()
    const { store, clock } = await makeStore(backend, { idb })
    await store.init()
    expect(store.state.status.INST).toBe('loaded')
    // No reload loop while the permission stays the same
    clock.now += RECHECK_INTERVAL_MS + 1
    expect(await store.recheck()).toBe(false)
    // Access granted later: next open fetches the missing half
    backend.fail = false
    const second = await makeStore(backend, { idb })
    await second.store.init()
    expect(second.store.getTarget('INST').cmd.length).toBeGreaterThan(0)
  })
})
