/*
 * Per-target cache of normalized definitions + serialized search index.
 * IndexedDB when available, memory-only otherwise (some locked-down browsers).
 *
 * Key: scope | username | target. The username keeps users on a shared lab PC
 * from seeing each other's cached targets (Enterprise role checks happen in
 * the API, so a cached copy must never outlive a user switch).
 */

const DB_NAME = 'openc3-defexplorer'
const STORE = 'targets'
// Bump when the normalized model or index options change so old caches are ignored.
export const CACHE_VERSION = 2

export function cacheKey(scope, user, target) {
  return `${scope || 'DEFAULT'}|${user || 'anonymous'}|${target}`
}

class MemoryBackend {
  constructor() {
    this.map = new Map()
  }
  async get(key) {
    return this.map.get(key)
  }
  async put(rec) {
    this.map.set(rec.key, rec)
  }
  async delete(key) {
    this.map.delete(key)
  }
  async keys() {
    return [...this.map.keys()]
  }
}

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

class IdbBackend {
  constructor(db) {
    this.db = db
  }
  _store(mode) {
    return this.db.transaction(STORE, mode).objectStore(STORE)
  }
  get(key) {
    return req(this._store('readonly').get(key))
  }
  put(rec) {
    return req(this._store('readwrite').put(rec))
  }
  delete(key) {
    return req(this._store('readwrite').delete(key))
  }
  keys() {
    return req(this._store('readonly').getAllKeys())
  }
}

function openIdb(idb) {
  return new Promise((resolve, reject) => {
    let r
    try {
      r = idb.open(DB_NAME, 1)
    } catch (e) {
      reject(e)
      return
    }
    r.onupgradeneeded = () => {
      const db = r.result
      if (!db.objectStoreNames.contains(STORE))
        db.createObjectStore(STORE, { keyPath: 'key' })
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.onblocked = () => reject(new Error('IndexedDB blocked'))
  })
}

/** Best effort wipe while the page is unloading (the worker is going away too). */
export function deleteCacheDatabase(idb = globalThis.indexedDB) {
  try {
    idb.deleteDatabase(DB_NAME)
  } catch {
    /* nothing more we can do */
  }
}

export class DefinitionCache {
  constructor({ scope, user, indexedDB } = {}) {
    this.scope = scope || 'DEFAULT'
    this.user = user || 'anonymous'
    this._idb = indexedDB === undefined ? globalThis.indexedDB : indexedDB
    this.backend = null
    this.mode = null // 'indexeddb' | 'memory'
    this.error = null
  }

  async open() {
    if (this.backend) return this
    if (this._idb) {
      try {
        const db = await openIdb(this._idb)
        this.backend = new IdbBackend(db)
        this.mode = 'indexeddb'
        return this
      } catch (e) {
        this.error = e
      }
    }
    this.backend = new MemoryBackend()
    this.mode = 'memory'
    return this
  }

  key(target) {
    return cacheKey(this.scope, this.user, target)
  }

  /** Cached entry for a target, or null if missing, stale-format or stamp mismatch. */
  async get(target, stamp) {
    await this.open()
    try {
      const rec = await this.backend.get(this.key(target))
      if (!rec || rec.v !== CACHE_VERSION) return null
      if (stamp !== undefined && stamp !== null && rec.stamp !== stamp)
        return null
      return rec
    } catch {
      return null
    }
  }

  async put(target, stamp, defs, indexJson) {
    await this.open()
    const rec = {
      key: this.key(target),
      v: CACHE_VERSION,
      scope: this.scope,
      user: this.user,
      target,
      stamp,
      defs,
      indexJson,
      savedAt: Date.now(),
    }
    try {
      await this.backend.put(rec)
    } catch (e) {
      // Quota or clone failure: keep working without the cache entry
      this.error = e
    }
    return rec
  }

  async delete(target) {
    await this.open()
    await this.backend.delete(this.key(target))
  }

  /** Remove every entry for this scope+user (refresh button). */
  async clear() {
    await this.open()
    const prefix = cacheKey(this.scope, this.user, '')
    const keys = await this.backend.keys()
    for (const k of keys)
      if (String(k).startsWith(prefix)) await this.backend.delete(k)
  }

  /** Remove everything, for every user and scope. */
  async clearAll() {
    await this.open()
    for (const k of await this.backend.keys()) await this.backend.delete(k)
  }

  /** Remove entries belonging to other users on this browser (shared lab PCs). */
  async purgeOtherUsers() {
    await this.open()
    const keys = await this.backend.keys()
    for (const k of keys) {
      const [, user] = String(k).split('|')
      if (user !== this.user) await this.backend.delete(k)
    }
  }
}
