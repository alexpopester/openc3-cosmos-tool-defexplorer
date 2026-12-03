/*
 * Loads every target's definitions, keeps the cache and search index in step,
 * and rechecks version stamps so plugin updates show up without a refresh.
 *
 * Framework-agnostic: the Vue layer passes `reactive` and `markRaw` in so the
 * 100k-item definition objects are never made deeply reactive.
 */
import { normalizePacket, targetStamp, itemId } from './defs.js'
import { slice, SLICE_ITEMS } from './indexBackend.js'

const errorMessage = (e) => String((e && e.message) || e)
const isDenied = (msg) =>
  /not authorized|unauthorized|forbidden|permission/i.test(msg)

export const RECHECK_INTERVAL_MS = 60 * 1000

/** Run fn over items with at most `limit` in flight. */
export async function pool(items, limit, fn) {
  const queue = [...items]
  const workers = Array.from(
    { length: Math.min(limit, queue.length) },
    async () => {
      while (queue.length) {
        const item = queue.shift()
        await fn(item)
      }
    },
  )
  await Promise.all(workers)
}

const yieldToUI = () => new Promise((r) => setTimeout(r, 0))

/** Normalize packets in slices so a 100k-item target doesn't freeze the UI thread. */
export async function normalizeChunked(raws, kind, target, budgetMs = 12) {
  const out = []
  let start = performance.now()
  for (const raw of raws || []) {
    out.push(normalizePacket(raw, kind, target))
    if (performance.now() - start > budgetMs) {
      await yieldToUI()
      start = performance.now()
    }
  }
  return out
}

export class DefinitionStore {
  /**
   * @param api     DefinitionApi (read-only COSMOS API)
   * @param search  index client from createSearchClient() (search + cache, usually in a worker)
   * @param scope, user  cache key parts
   */
  constructor({
    api,
    search,
    scope = 'DEFAULT',
    user = 'anonymous',
    useIndexedDB = true,
    session = { changed: false, remember() {} },
    concurrency = 4,
    reactive = (x) => x,
    markRaw = (x) => x,
    now = () => Date.now(),
  }) {
    this.api = api
    this.search = search
    this.scope = scope
    this.user = user
    this.useIndexedDB = useIndexedDB
    this.session = session
    this.saved = Promise.resolve()
    this.concurrency = concurrency
    this.markRaw = markRaw
    this.now = now
    this.targets = new Map() // name -> normalized target (raw, non-reactive)
    this.adhoc = new Map() // id -> packet fetched ahead of its target (deep links)
    this.lastCheck = 0
    this._checking = null
    this.state = reactive({
      targetNames: [],
      status: {}, // name -> 'pending' | 'loading' | 'loaded' | 'cached' | 'error' | 'denied'
      errors: {}, // name -> message
      loading: false,
      fatal: null,
      itemCount: 0,
      packetCount: 0,
      version: 0, // bumps whenever definitions change
      cacheMode: null,
      saving: false,
      searchMode: search ? search.mode : null,
      startedAt: 0,
      firstTargetAt: 0,
      doneAt: 0,
    })
  }

  get loadedCount() {
    return Object.values(this.state.status).filter(
      (s) => s === 'loaded' || s === 'cached',
    ).length
  }

  _setTarget(defs) {
    this.targets.set(defs.name, this.markRaw(defs))
    for (const kind of ['cmd', 'tlm'])
      for (const p of defs[kind])
        this.adhoc.delete(itemId(kind, p.target, p.name))
    this._recount()
  }

  _dropTarget(name) {
    this.targets.delete(name)
    delete this.state.status[name]
    delete this.state.errors[name]
    this._recount()
  }

  _recount() {
    let items = 0
    let packets = 0
    for (const t of this.targets.values()) {
      for (const kind of ['cmd', 'tlm']) {
        packets += t[kind].length
        for (const p of t[kind]) items += p.itemCount || 0
      }
    }
    this.state.itemCount = items
    this.state.packetCount = packets
    this.state.version++
  }

  async init() {
    const { cacheMode } = await this.search.configure({
      scope: this.scope,
      user: this.user,
      useIndexedDB: this.useIndexedDB,
    })
    this.state.cacheMode = cacheMode
    // Definitions cached by an earlier login must not be shown to this one
    if (this.session.changed) {
      await this.search.clearAll()
      this.session.remember()
    }
    // Shared lab PCs: never keep another user's cached definitions around
    try {
      await this.search.purgeOtherUsers()
    } catch {
      /* best effort */
    }
    return this.loadAll()
  }

  async loadAll({ force = false } = {}) {
    this.state.loading = true
    this.state.fatal = null
    this.state.startedAt = this.now()
    this.state.firstTargetAt = 0
    this.state.doneAt = 0
    let names
    try {
      names = await this.api.getTargetNames()
    } catch (e) {
      this.state.fatal = `Could not list targets: ${e.message || e}`
      this.state.loading = false
      return
    }
    names = [...(names || [])].sort()
    for (const n of [...this.targets.keys()])
      if (!names.includes(n)) this._dropTarget(n)
    this.state.targetNames = names
    for (const n of names)
      if (!this.state.status[n] || force) this.state.status[n] = 'pending'
    await pool(names, this.concurrency, (n) => this.loadTarget(n, { force }))
    this.lastCheck = this.now()
    this.state.loading = false
    this.state.doneAt = this.now()
    this._save()
  }

  /** Finish writing big targets to the cache in the background. */
  _save() {
    this.state.saving = true
    this.saved = this.search
      .flush()
      .catch(() => {})
      .then(() => {
        this.state.saving = false
      })
  }

  /** Load one target from cache (if its stamp matches) or from the API. */
  async loadTarget(name, { force = false, targetHash } = {}) {
    this.state.status[name] = 'loading'
    try {
      const thash = targetHash || (await this.api.getTarget(name))
      const stamp = targetStamp(thash)
      const ignoredParameters = (thash && thash.ignored_parameters) || []
      if (!force && stamp) {
        const hit = await this.search.restore(name, stamp)
        if (hit.hit) {
          const defs = {
            name,
            stamp,
            ignoredParameters: hit.ignoredParameters,
            cmd: [],
            tlm: [],
          }
          for (const kind of ['cmd', 'tlm']) {
            let start = 0
            while (start !== -1) {
              const part = await this.search.pull(
                name,
                kind,
                start,
                SLICE_ITEMS,
              )
              for (const p of part.packets) defs[kind].push(p)
              start = part.next
            }
          }
          await this.search.release(name)
          this._setTarget(defs)
          this._markLoaded(name, 'cached')
          return
        }
      }
      const failures = []
      const [cmd, tlm] = await Promise.all([
        this.api.getAllCmds(name).catch((e) => (failures.push(e), [])),
        this.api.getAllTlm(name).catch((e) => (failures.push(e), [])),
      ])
      if (failures.length === 2) {
        // Enterprise: no cmd_info and no tlm permission on this target -> treat as not visible
        const msg = errorMessage(failures[0])
        this.targets.delete(name)
        await this.search.remove(name)
        this.state.status[name] = isDenied(msg) ? 'denied' : 'error'
        this.state.errors[name] = msg
        this._recount()
        return
      }
      // Only one half loaded. Never cache it: the missing half would look empty
      // until the stamp changed. A role limited to one half is normal; anything
      // else is an error, kept without a stamp so the next recheck retries it.
      const failure = failures.length ? errorMessage(failures[0]) : null
      const retry = failure !== null && !isDenied(failure)
      const defs = {
        name,
        stamp: retry ? null : stamp,
        ignoredParameters,
        cmd: await normalizeChunked(cmd, 'cmd', name),
        tlm: await normalizeChunked(tlm, 'tlm', name),
      }
      // Hand the definitions to the index backend in slices, then build + cache there
      for (const kind of ['cmd', 'tlm']) {
        let start = 0
        while (start !== -1) {
          const part = slice(defs[kind], start, SLICE_ITEMS)
          await this.search.ingest(name, kind, part.packets)
          start = part.next
        }
      }
      this._setTarget(defs)
      await this.search.commit(name, failure === null ? stamp : null, {
        ignoredParameters,
      })
      this._markLoaded(name, retry ? 'error' : 'loaded')
      if (retry) this.state.errors[name] = failure
    } catch (e) {
      const msg = errorMessage(e)
      this.state.status[name] = isDenied(msg) ? 'denied' : 'error'
      this.state.errors[name] = msg
    }
  }

  _markLoaded(name, how) {
    this.state.status[name] = how
    delete this.state.errors[name]
    if (!this.state.firstTargetAt) this.state.firstTargetAt = this.now()
  }

  /** Refresh button: drop the cache and reload everything from the API. */
  async refresh() {
    await this.search.clearCache()
    this.targets.clear()
    this.adhoc.clear()
    this.state.status = {}
    this.state.errors = {}
    this._recount()
    return this.loadAll({ force: true })
  }

  /**
   * Called on window focus. At most once per RECHECK_INTERVAL_MS, compares
   * every target's stamp and reloads only the ones that changed.
   */
  async recheck({ ignoreThrottle = false } = {}) {
    if (this.state.loading) return false
    if (!ignoreThrottle && this.now() - this.lastCheck < RECHECK_INTERVAL_MS)
      return false
    if (this._checking) return this._checking
    this.lastCheck = this.now()
    this._checking = (async () => {
      let changed = false
      let names
      try {
        names = [...(await this.api.getTargetNames())].sort()
      } catch {
        return false
      }
      for (const n of [...this.targets.keys()]) {
        if (!names.includes(n)) {
          this._dropTarget(n)
          await this.search.remove(n)
          changed = true
        }
      }
      this.state.targetNames = names
      await pool(names, this.concurrency, async (n) => {
        const current = this.targets.get(n)
        let thash
        try {
          thash = await this.api.getTarget(n)
        } catch {
          return
        }
        const stamp = targetStamp(thash)
        if (!current || !stamp || current.stamp !== stamp) {
          changed = true
          await this.loadTarget(n, { force: true, targetHash: thash })
        }
      })
      if (changed) this._save()
      return changed
    })()
    try {
      return await this._checking
    } finally {
      this._checking = null
    }
  }

  getTarget(name) {
    return this.targets.get(name)
  }

  getPacket(kind, target, packet) {
    const t = this.targets.get(target)
    if (t) {
      const p = t[kind]?.find((x) => x.name === packet)
      if (p) return p
    }
    return this.adhoc.get(itemId(kind, target, packet)) || null
  }

  getItem(kind, target, packet, item) {
    const p = this.getPacket(kind, target, packet)
    return p ? p.items.find((i) => i.name === item) || null : null
  }

  ignoredParameters(target) {
    return this.targets.get(target)?.ignoredParameters || []
  }

  /** Deep links: fetch one packet directly if its target hasn't loaded yet. */
  async ensurePacket(kind, target, packet) {
    const existing = this.getPacket(kind, target, packet)
    if (existing) return existing
    try {
      const raw =
        kind === 'cmd'
          ? await this.api.getCmd(target, packet)
          : await this.api.getTlm(target, packet)
      if (!raw) return null
      const p = this.markRaw(normalizePacket(raw, kind, target))
      // The target may have finished loading while we waited
      const again = this.getPacket(kind, target, packet)
      if (again) return again
      this.adhoc.set(itemId(kind, target, packet), p)
      this.state.version++
      return p
    } catch {
      return null
    }
  }
}
