import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import {
  IndexBackend,
  slice,
  DEFER_DOCUMENTS,
} from '@/services/indexBackend.js'
import { normalizeTarget } from '@/services/defs.js'
import { emptyFilters } from '@/services/search.js'
import { demoTargets } from '../fixtures/demo.js'

const inst = normalizeTarget('INST', demoTargets().INST, 'stamp1')

describe('slice', () => {
  it('bounds slices by item count and always makes progress', () => {
    const pk = (n) => ({ items: Array(n).fill({}) })
    const pkts = [pk(3), pk(3), pk(10), pk(1)]
    expect(slice(pkts, 0, 8)).toEqual({ packets: [pkts[0], pkts[1]], next: 2 })
    expect(slice(pkts, 2, 8)).toEqual({ packets: [pkts[2]], next: 3 }) // oversized packet still goes alone
    expect(slice(pkts, 3, 8)).toEqual({ packets: [pkts[3]], next: -1 })
  })
})

describe('IndexBackend', () => {
  it('ingest + commit builds the index and caches; restore + pull returns identical definitions', async () => {
    const idb = new IDBFactory()
    const a = new IndexBackend({ indexedDB: idb })
    expect((await a.configure({ scope: 'DEFAULT', user: 'u' })).cacheMode).toBe(
      'indexeddb',
    )
    for (const kind of ['cmd', 'tlm']) {
      let start = 0
      while (start !== -1) {
        const part = slice(inst[kind], start, 50)
        a.ingest('INST', kind, part.packets)
        start = part.next
      }
    }
    await a.commit('INST', 'stamp1', { ignoredParameters: ['CCSDSVER'] })
    expect(a.search('TEMP1', emptyFilters()).total).toBeGreaterThan(0)

    const b = new IndexBackend({ indexedDB: idb })
    await b.configure({ scope: 'DEFAULT', user: 'u' })
    expect((await b.restore('INST', 'other-stamp')).hit).toBe(false)
    const hit = await b.restore('INST', 'stamp1')
    expect(hit).toMatchObject({
      hit: true,
      ignoredParameters: ['CCSDSVER'],
      counts: { cmd: inst.cmd.length, tlm: inst.tlm.length },
    })
    const pulled = { cmd: [], tlm: [] }
    for (const kind of ['cmd', 'tlm']) {
      let start = 0
      while (start !== -1) {
        const part = b.pull('INST', kind, start, 50)
        pulled[kind].push(...part.packets)
        start = part.next
      }
    }
    b.release('INST')
    expect(pulled.cmd).toEqual(inst.cmd)
    expect(pulled.tlm).toEqual(inst.tlm)
    expect(b.search('INST HEALTH_STATUS TEMP1', emptyFilters()).exact).toBe(
      true,
    )
  })

  it('reports memory mode when IndexedDB is disabled', async () => {
    const b = new IndexBackend({ indexedDB: new IDBFactory() })
    expect(
      (await b.configure({ scope: 'S', user: 'u', useIndexedDB: false }))
        .cacheMode,
    ).toBe('memory')
  })

  it('rejects queries shorter than 2 characters (unless filters are set)', () => {
    const b = new IndexBackend()
    b.ingest('INST', 'tlm', inst.tlm)
    return b.commit('INST', null).then(() => {
      expect(b.search('T', emptyFilters())).toMatchObject({
        total: 0,
        tooShort: true,
      })
    })
  })
})

describe('saving big targets', () => {
  const big = (description = 'first') => [
    {
      kind: 'tlm',
      target: 'BIG',
      name: 'PKT',
      description,
      itemCount: DEFER_DOCUMENTS,
      items: Array.from({ length: DEFER_DOCUMENTS }, (_, i) => ({
        kind: 'tlm',
        target: 'BIG',
        packet: 'PKT',
        name: `ITEM${i}`,
        dataType: 'UINT',
      })),
    },
  ]
  async function backend(idb = new IDBFactory()) {
    const b = new IndexBackend({ indexedDB: idb, idleMs: 0 })
    await b.configure({ scope: 'S', user: 'u' })
    b.ingest('BIG', 'tlm', big())
    await b.commit('BIG', 's1')
    return b
  }

  it('is searchable after commit and cached after flush', async () => {
    const b = await backend()
    expect(b.search('ITEM42', emptyFilters()).total).toBeGreaterThan(0)
    expect(await b.cache.get('BIG', 's1')).toBeNull()
    await b.flush()
    expect(await b.restore('BIG', 's1')).toMatchObject({ hit: true })
  })

  it('refresh, removal or a new login cancels the write', async () => {
    for (const cancel of ['clearCache', 'clearAll', 'remove']) {
      const b = await backend()
      await b[cancel]('BIG')
      await b.flush()
      expect(await b.cache.get('BIG', 's1'), cancel).toBeNull()
    }
  })

  it('only the newest version is written', async () => {
    const b = await backend()
    b.ingest('BIG', 'tlm', big('second'))
    await b.commit('BIG', 's2')
    await b.flush()
    expect(await b.cache.get('BIG', 's1')).toBeNull()
    expect((await b.cache.get('BIG', 's2')).defs.tlm[0].description).toBe(
      'second',
    )
  })

  it('waits for a pause in searching', async () => {
    const b = await backend()
    b.idleMs = 60
    b.search('ITEM1', emptyFilters())
    const done = b.flush()
    await new Promise((r) => setTimeout(r, 20))
    expect(await b.cache.get('BIG', 's1')).toBeNull()
    await done
    expect(await b.cache.get('BIG', 's1')).not.toBeNull()
  })
})
