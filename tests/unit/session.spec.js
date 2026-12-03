import { describe, it, expect } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { sessionId, cacheSession } from '@/services/session.js'
import { DefinitionStore } from '@/services/loader.js'
import { DefinitionApi } from '@/services/api.js'
import { createSearchClient } from '@/services/searchClient.js'
import { MockBackend } from '../../dev/shims/js-common-services.js'

const jwt = (body) => `h.${btoa(JSON.stringify(body))}.s`
function memoryStorage() {
  const m = new Map()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }
}

describe('sessionId', () => {
  it('stays the same when an Enterprise token refreshes', () => {
    expect(sessionId(jwt({ sid: 'a', exp: 1 }))).toBe(
      sessionId(jwt({ sid: 'a', exp: 2 })),
    )
    expect(sessionId(jwt({ sid: 'a' }))).not.toBe(sessionId(jwt({ sid: 'b' })))
  })
  it('differs between Core logins and never contains the token', () => {
    expect(sessionId('ses_one')).not.toBe(sessionId('ses_two'))
    expect(sessionId('ses_one')).not.toContain('ses_one')
    expect(sessionId('')).toBeNull()
  })
})

describe('cacheSession', () => {
  it('reports a change once per login', () => {
    const st = memoryStorage()
    const first = cacheSession(st, 'ses_one')
    expect(first.changed).toBe(true)
    first.remember()
    expect(cacheSession(st, 'ses_one').changed).toBe(false)
    expect(cacheSession(st, 'ses_two').changed).toBe(true)
  })
  it('treats blocked storage as a new login', () => {
    const st = {
      getItem() {
        throw new Error('blocked')
      },
      setItem() {
        throw new Error('blocked')
      },
    }
    const s = cacheSession(st, 'ses_one')
    expect(s.changed).toBe(true)
    expect(() => s.remember()).not.toThrow()
  })
})

describe('DefinitionStore and logins', () => {
  it('reuses the cache within a login and drops it for the next one', async () => {
    const backend = new MockBackend()
    const idb = new IDBFactory()
    const storage = memoryStorage()
    const open = async (token) => {
      const search = await createSearchClient({
        forceLocal: true,
        indexedDB: idb,
      })
      const store = new DefinitionStore({
        api: new DefinitionApi(backend),
        search,
        session: cacheSession(storage, token),
      })
      await store.init()
      return store.state.status.INST
    }
    expect(await open('ses_one')).toBe('loaded')
    expect(await open('ses_one')).toBe('cached')
    expect(await open('ses_two')).toBe('loaded')
  })
})
