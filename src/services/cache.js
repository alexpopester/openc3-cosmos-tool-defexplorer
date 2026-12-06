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
// Bump when the normalized model, the index options or the checks in lint.js
// change (their results are cached with the definitions) so old caches are ignored.
export const CACHE_VERSION = 5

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
  constructor(db, idb) {
    this.idb = idb
    this.db = null
    this.opening = null
    this.active = 0
    this.gone = false
    this._attach(db)
    this._closeIfIdle()
  }
  /**
   * The database is only open while an operation runs: logout deletes it while
   * the page unloads, and an open connection (the worker would keep one) blocks
   * that delete until the page is gone, so the definitions would stay behind.
   * Once another page deletes or upgrades it, this cache stops using it, so a
   * save still in flight can't write the definitions back after a logout.
   */
  _attach(db) {
    this.db = db
    db.onversionchange = () => {
      this.gone = true
      db.close()
      if (this.db === db) this.db = null
    }
    return db
  }
  _open() {
    if (this.db) return Promise.resolve(this.db)
    if (!this.opening)
      this.opening = openIdb(this.idb, { create: false })
        .then((db) => this._attach(db))
        .catch((e) => {
          if (e instanceof DatabaseDeleted) this.gone = true
          throw e
        })
        .finally(() => {
          this.opening = null
        })
    return this.opening
  }
  _closeIfIdle() {
    if (this.active === 0 && this.db) {
      this.db.close()
      this.db = null
    }
  }
  async _run(mode, op, whenGone) {
    if (this.gone) return whenGone
    this.active++
    try {
      const db = await this._open()
      if (this.gone) return whenGone
      return await req(op(db.transaction(STORE, mode).objectStore(STORE)))
    } catch (e) {
      if (this.gone) return whenGone
      throw e
    } finally {
      this.active--
      this._closeIfIdle()
    }
  }
  get(key) {
    return this._run('readonly', (s) => s.get(key), undefined)
  }
  put(rec) {
    return this._run('readwrite', (s) => s.put(rec), undefined)
  }
  delete(key) {
    return this._run('readwrite', (s) => s.delete(key), undefined)
  }
  keys() {
    return this._run('readonly', (s) => s.getAllKeys(), [])
  }
}

class DatabaseDeleted extends Error {}

/**
 * @param create  false when reopening: the database only goes missing when a
 *   logout deleted it, and recreating it would bring the definitions back.
 */
function openIdb(idb, { create = true } = {}) {
  return new Promise((resolve, reject) => {
    let r
    try {
      r = idb.open(DB_NAME, 1)
    } catch (e) {
      reject(e)
      return
    }
    r.onupgradeneeded = (e) => {
      if (!create && e.oldVersion === 0) {
        r.transaction.abort() // leaves no database behind
        reject(new DatabaseDeleted('the definitions cache was deleted'))
        return
      }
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
        this.backend = new IdbBackend(db, this._idb)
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
