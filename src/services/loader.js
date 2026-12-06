/*
 * Loads every target's definitions, keeps the cache and search index in step,
 * and rechecks version stamps so plugin updates show up without a refresh.
 *
 * Framework-agnostic: the Vue layer passes `reactive` and `markRaw` in so the
 * 100k-item definition objects are never made deeply reactive.
 */
import { normalizePacket, normalizeItem, targetStamp, itemId } from './defs.js'
import { lintTargetChunked, lintPacket } from './lint.js'
import { slice, SLICE_ITEMS } from './indexBackend.js'
import { describeProblem, errorMessage, isDenied } from './problems.js'

export const RECHECK_INTERVAL_MS = 60 * 1000

/**
 * Halves (commands or telemetry) with more packets than this are fetched one
 * packet at a time. One get_all_tlm for a 400-packet, 55k-item target is a
 * 21 MB response that OpenC3Api parses in a single 1.2 s main-thread task;
 * per-packet responses are small, arrive in parallel, and are normalized as
 * they come in. Measured against COSMOS 7.4.1: 3.3 s for get_all_tlm versus
 * 1.8 s for the same packets with 8 requests in flight.
 */
export const PER_PACKET_MIN = 40
/** Per-packet requests in flight across all targets (16 was slower than 8). */
export const PACKET_REQUESTS = 8

/** At most `limit` calls of run() in flight at once. */
export function limiter(limit) {
  let active = 0
  const waiting = []
  const next = () => {
    if (active >= limit || !waiting.length) return
    active++
    const { fn, resolve, reject } = waiting.shift()
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        active--
        next()
      })
  }
  return (fn) =>
    new Promise((resolve, reject) => {
      waiting.push({ fn, resolve, reject })
      next()
    })
}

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
    try {
      out.push(normalizePacket(raw, kind, target))
    } catch (e) {
      e.where = locate(raw, kind, target)
      throw e
    }
    if (performance.now() - start > budgetMs) {
      await yieldToUI()
      start = performance.now()
    }
  }
  return out
}

/** Name the packet, and the item if possible, that normalizePacket choked on. */
function locate(raw, kind, target) {
  const packet = (raw && raw.packet_name) || '(no name)'
  const where = `${kind} ${target} ${packet}`
  const items = raw && Array.isArray(raw.items) ? raw.items : []
  for (let i = 0; i < items.length; i++) {
    try {
      normalizeItem(items[i], { kind, target, name: packet })
    } catch {
      return `${where} ${(items[i] && items[i].name) || `(item number ${i + 1}, no name)`}`
    }
  }
  return where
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
    packetRequests = PACKET_REQUESTS,
    perPacketMin = PER_PACKET_MIN,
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
    this.packetSlot = limiter(packetRequests)
    this.perPacketMin = perPacketMin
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
      problems: {}, // name -> { when, loaded, list } for targets that failed
      loading: false,
      fatal: null,
      itemCount: 0,
      problemCount: 0, // definition problems (errors and warnings), services/lint.js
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
    delete this.state.problems[name]
    this._recount()
  }

  _recount() {
    let items = 0
    let packets = 0
    let problems = 0
    for (const t of this.targets.values()) {
      for (const kind of ['cmd', 'tlm']) {
        packets += t[kind].length
        for (const p of t[kind]) {
          items += p.itemCount || 0
          for (const i of p.issues || []) if (i.severity !== 'info') problems++
        }
      }
    }
    this.state.itemCount = items
    this.state.packetCount = packets
    this.state.problemCount = problems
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
    let step = 'info'
    let began = performance.now()
    try {
      const thash = targetHash || (await this.api.getTarget(name))
      step = 'restore'
      began = performance.now()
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
      began = performance.now()
      const failed = (step) => (error) => {
        const ms = performance.now() - began
        failures.push(describeProblem({ step, error, ms }))
        return []
      }
      // Definitions that can't be read fail the whole target; a failed request only its half
      const fetchKind = (kind) =>
        this._fetchKind(name, kind).catch((e) => {
          if (e.step === 'read') throw e
          return failed(kind)(e)
        })
      const [cmd, tlm] = await Promise.all([fetchKind('cmd'), fetchKind('tlm')])
      // A role limited to one half is normal, so only other failures count
      const problems = failures.filter((f) => !isDenied(f.message))
      if (failures.length === 2) {
        // Enterprise: no cmd_info and no tlm permission on this target -> treat as not visible
        this.targets.delete(name)
        await this.search.remove(name)
        if (problems.length) this._fail(name, problems)
        else {
          this.state.status[name] = 'denied'
          this.state.errors[name] = failures[0].message
          delete this.state.problems[name]
        }
        this._recount()
        return
      }
      // Only one half loaded. Never cache it: the missing half would look empty
      // until the stamp changed. A role limited to one half is normal; anything
      // else is an error, kept without a stamp so the next recheck retries it.
      const retry = problems.length > 0
      const defs = {
        name,
        stamp: retry ? null : stamp,
        ignoredParameters,
        cmd,
        tlm,
      }
      // Definition problems are part of the cached model; a bug here must not cost the target
      try {
        await lintTargetChunked(defs, yieldToUI)
      } catch {
        /* the problem list is extra; the definitions still load */
      }
      step = 'index'
      began = performance.now()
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
      await this.search.commit(name, failures.length ? null : stamp, {
        ignoredParameters,
      })
      this._markLoaded(name, 'loaded')
      if (retry) this._fail(name, problems)
    } catch (e) {
      const msg = errorMessage(e)
      if (step === 'info' && isDenied(msg)) {
        this.state.status[name] = 'denied'
        this.state.errors[name] = msg
        delete this.state.problems[name]
      } else {
        const ms = performance.now() - began
        this._fail(name, [
          describeProblem({ step: e.step || step, error: e, ms }),
        ])
      }
    }
  }

  /**
   * One half (commands or telemetry) of a target, normalized. Small halves
   * come from one get_all_* call; big ones packet by packet (PER_PACKET_MIN).
   * Errors from definitions that can't be read have step 'read'.
   */
  async _fetchKind(target, kind) {
    let names = null
    try {
      names = await this.api.getPacketNames(target, kind)
    } catch {
      // get_all_* below reports the real problem (or works on an older COSMOS)
    }
    if (!Array.isArray(names) || names.length <= this.perPacketMin) {
      // Also when names is []: COSMOS returns [] instead of raising for some errors
      const raws = await (kind === 'cmd'
        ? this.api.getAllCmds(target)
        : this.api.getAllTlm(target))
      try {
        return await normalizeChunked(raws, kind, target)
      } catch (e) {
        e.step = 'read'
        throw e
      }
    }
    const out = new Array(names.length)
    let failed = false
    await Promise.all(
      names.map((packet, i) =>
        this.packetSlot(async () => {
          if (failed) return
          let raw
          try {
            raw = await (kind === 'cmd'
              ? this.api.getCmd(target, packet)
              : this.api.getTlm(target, packet))
          } catch (e) {
            // Removed since the names were listed: the stamp recheck reloads the target
            if (/Packet '.*' does not exist/i.test(errorMessage(e))) return
            failed = true
            e.where = e.where || `${kind} ${target} ${packet}`
            e.request = kind === 'cmd' ? 'get_cmd' : 'get_tlm'
            throw e
          }
          if (!raw) return
          try {
            out[i] = normalizePacket(raw, kind, target)
          } catch (e) {
            failed = true
            e.where = locate(raw, kind, target)
            e.step = 'read'
            throw e
          }
        }),
      ),
    )
    return out.filter(Boolean)
  }

  /** Load one failed target again. */
  async retry(name) {
    if (this.state.loading || this.state.status[name] === 'loading') return
    await this.loadTarget(name, { force: true })
    this._save()
  }

  _fail(name, list) {
    const t = this.targets.get(name)
    const count = (kind, noun) => {
      const n = t ? t[kind].length : 0
      return `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`
    }
    this.state.status[name] = 'error'
    this.state.errors[name] = list.map((p) => p.message).join('; ')
    this.state.problems[name] = {
      when: new Date().toISOString(),
      loaded: t
        ? `Available in the tree: ${count('cmd', 'command')} and ${count('tlm', 'telemetry packet')}.`
        : 'Nothing from this target is available.',
      list,
    }
  }

  _markLoaded(name, how) {
    this.state.status[name] = how
    delete this.state.errors[name]
    delete this.state.problems[name]
    if (!this.state.firstTargetAt) this.state.firstTargetAt = this.now()
  }

  /** Refresh button: drop the cache and reload everything from the API. */
  async refresh() {
    await this.search.clearCache()
    this.targets.clear()
    this.adhoc.clear()
    this.state.status = {}
    this.state.errors = {}
    this.state.problems = {}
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
      const p = normalizePacket(raw, kind, target)
      try {
        lintPacket(p)
      } catch {
        /* problems are extra */
      }
      this.markRaw(p)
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
