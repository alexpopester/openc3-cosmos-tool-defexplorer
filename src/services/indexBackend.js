/*
 * Everything heavy that isn't UI: the search engine and the IndexedDB cache.
 * Runs inside workers/indexer.js (normally) or on the main thread (fallback,
 * unit tests). Definitions cross the worker boundary in slices so no single
 * structured clone of a 100k-item target ever blocks the UI thread.
 *
 * Load from API:   ingest(name, kind, packets)...  then commit(name, stamp, meta)
 * Load from cache: restore(name, stamp)  then pull(name, kind, start, maxItems)...  then release(name)
 * After loading:   flush() writes big targets to the cache once the user is idle
 */
import { SearchEngine, buildDocs } from './search.js'
import { DefinitionCache } from './cache.js'

export const SLICE_ITEMS = 2500
// Serializing a bigger index takes long enough to hold up loading and searches
export const DEFER_DOCUMENTS = 5000
const IDLE_MS = 1000

export class IndexBackend {
  constructor({ indexedDB, idleMs = IDLE_MS } = {}) {
    this.engine = new SearchEngine()
    this.indexedDB = indexedDB
    this.cache = null
    this.pending = new Map() // name -> { cmd: [], tlm: [] } being ingested
    this.unsaved = new Map() // name -> big target waiting for flush()
    this.idleMs = idleMs
    this.lastActive = 0
    this.restored = new Map() // name -> cached defs waiting to be pulled
  }

  async configure({ scope, user, useIndexedDB = true }) {
    // useIndexedDB=false when the page itself has no IndexedDB (locked-down browser)
    const idb = useIndexedDB ? this.indexedDB : null
    this.cache = new DefinitionCache({ scope, user, indexedDB: idb })
    await this.cache.open()
    return { cacheMode: this.cache.mode }
  }

  async purgeOtherUsers() {
    await this.cache.purgeOtherUsers()
    return true
  }

  /** Forget every user's cached definitions (new login). Keeps what is loaded. */
  async clearAll() {
    this.unsaved.clear()
    await this.cache.clearAll()
    return true
  }

  async clearCache() {
    this.unsaved.clear()
    await this.cache.clear()
    this.engine.clear()
    this.pending.clear()
    this.restored.clear()
    return true
  }

  /** Cached target with a matching stamp -> load its index, keep defs for pull(). */
  async restore(name, stamp) {
    const rec = stamp ? await this.cache.get(name, stamp) : null
    if (!rec || !rec.defs || !rec.indexJson) return { hit: false }
    this.engine.load(name, rec.indexJson)
    this.restored.set(name, rec.defs)
    const d = rec.defs
    return {
      hit: true,
      ignoredParameters: d.ignoredParameters || [],
      counts: { cmd: d.cmd.length, tlm: d.tlm.length },
    }
  }

  /** Next slice of packets (bounded by item count). next === -1 when done. */
  pull(name, kind, start = 0, maxItems = SLICE_ITEMS) {
    const defs = this.restored.get(name)
    if (!defs) throw new Error(`No restored definitions for ${name}`)
    return slice(defs[kind], start, maxItems)
  }

  release(name) {
    this.restored.delete(name)
    return true
  }

  ingest(name, kind, packets) {
    let p = this.pending.get(name)
    if (!p) this.pending.set(name, (p = { cmd: [], tlm: [] }))
    for (const pkt of packets) p[kind].push(pkt)
    return true
  }

  /** Build the index for an ingested target and write it to the cache. */
  async commit(name, stamp, { ignoredParameters = [] } = {}) {
    const p = this.pending.get(name) || { cmd: [], tlm: [] }
    this.pending.delete(name)
    const defs = { name, stamp, ignoredParameters, cmd: p.cmd, tlm: p.tlm }
    const docs = buildDocs(defs)
    this.engine.build(name, docs)
    this.lastActive = Date.now()
    this.unsaved.delete(name)
    if (stamp && this.cache) {
      if (docs.length > DEFER_DOCUMENTS) this.unsaved.set(name, defs)
      else await this._save(defs)
    }
    return { ok: true, documents: docs.length }
  }

  async _save(defs) {
    const json = this.engine.serialize(defs.name)
    await this.cache.put(defs.name, defs.stamp, defs, json)
  }

  /** Write deferred targets, waiting for a pause in searching before each one. */
  async flush() {
    while (this.unsaved.size) {
      const wait = this.lastActive + this.idleMs - Date.now()
      if (wait > 0) {
        await new Promise((r) => setTimeout(r, wait))
        continue
      }
      const [name, defs] = this.unsaved.entries().next().value
      this.unsaved.delete(name)
      await this._save(defs)
    }
    return true
  }

  remove(name) {
    this.engine.remove(name)
    this.unsaved.delete(name)
    this.pending.delete(name)
    this.restored.delete(name)
    return true
  }

  clear() {
    this.engine.clear()
    return true
  }

  search(query, filters, limit) {
    this.lastActive = Date.now()
    return this.engine.search(query, filters, limit)
  }

  count() {
    return this.engine.documentCount
  }
}

/** Packets[start..] up to maxItems items (always at least one packet). */
export function slice(packets, start, maxItems) {
  const out = []
  let items = 0
  let i = start
  while (i < packets.length) {
    const n = (packets[i].items ? packets[i].items.length : 0) + 1
    if (out.length && items + n > maxItems) break
    out.push(packets[i])
    items += n
    i++
  }
  return { packets: out, next: i < packets.length ? i : -1 }
}

export const BACKEND_OPS = [
  'configure',
  'purgeOtherUsers',
  'clearAll',
  'clearCache',
  'restore',
  'pull',
  'release',
  'ingest',
  'commit',
  'flush',
  'remove',
  'clear',
  'search',
  'count',
]
