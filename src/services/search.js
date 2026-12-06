/*
 * In-memory full-text search over every packet, item and parameter.
 * One MiniSearch index per target so a target can be rebuilt, cached and
 * restored on its own. Runs inside workers/indexer.js in the browser and
 * directly in unit tests.
 */
import MiniSearch from 'minisearch'
import { itemId, packetPath } from './defs.js'
import { firstLine } from './format.js'

export const FLAG_NAMES = [
  'hasLimits',
  'hasStates',
  'hasConversion',
  'derived',
  'hazardous',
  'hasProblems',
]

// Flags a packet itself can carry; any other flag lists items only
const PACKET_FLAGS = new Set(['hasProblems'])

/** Names of the items in errors or warnings from services/lint.js. */
function problemItems(packet) {
  const names = new Set()
  for (const i of packet.issues || [])
    if (i.severity !== 'info') for (const n of i.items || []) names.add(n)
  return names
}

const hasProblems = (packet) =>
  (packet.issues || []).some((i) => i.severity !== 'info')

const SPLIT = /[\s\p{P}\p{S}]+/u

/** Split on whitespace, punctuation and symbols (including "_"). Names also keep their full form. */
export function tokenize(text, fieldName) {
  if (text === undefined || text === null) return []
  const str = String(text)
  const parts = str.split(SPLIT).filter(Boolean)
  if (fieldName === 'name') {
    const whole = str.trim()
    if (whole && !parts.includes(whole)) parts.push(whole)
  }
  return parts
}

const processTerm = (term) => term.toLowerCase()

export const INDEX_OPTIONS = {
  idField: 'id',
  fields: [
    'name',
    'path',
    'description',
    'states',
    'units',
    'packet_description',
  ],
  storeFields: [
    'docType',
    'kind',
    'target',
    'packet',
    'name',
    'dataType',
    'units',
    'desc',
    'flags',
    'hiddenPacket',
    'seq',
  ],
  tokenize,
  processTerm,
}

const BOOST = {
  name: 4,
  path: 3,
  description: 2,
  states: 2,
  units: 1,
  packet_description: 1,
}

export function itemFlags(item, packet, problems = problemItems(packet)) {
  const flags = []
  if (item.limits) flags.push('hasLimits')
  if (item.states && item.states.length) flags.push('hasStates')
  if (item.readConversion || item.writeConversion) flags.push('hasConversion')
  if (item.derived) flags.push('derived')
  if (packet.hazardous || (item.states && item.states.some((s) => s.hazardous)))
    flags.push('hazardous')
  if (problems.has(item.name)) flags.push('hasProblems')
  return flags
}

/**
 * Search documents for one normalized target, in tree order: commands then
 * telemetry, each packet followed by its items. `seq` records that position.
 */
export function buildDocs(target) {
  const docs = []
  const seen = new Set()
  // Errors name the definition; only the message survives leaving the worker
  const add = (id, make) => {
    // A repeated name is listed in the tree; search keeps the first
    if (seen.has(id)) return
    seen.add(id)
    try {
      docs.push({ id, ...make(), seq: docs.length })
    } catch (e) {
      throw new Error(`${e.message} [at ${id}]`)
    }
  }
  for (const kind of ['cmd', 'tlm']) {
    for (const p of target[kind] || []) {
      const hiddenPacket = !!(p.hidden || p.disabled)
      const problems = problemItems(p)
      add(itemId(kind, p.target, p.name), () => ({
        docType: 'packet',
        kind,
        target: p.target,
        packet: p.name,
        name: p.name,
        path: packetPath(p),
        description: p.description,
        desc: firstLine(p.description).slice(0, 160),
        dataType: '',
        units: '',
        states: '',
        packet_description: '',
        flags: [
          ...(p.hazardous ? ['hazardous'] : []),
          ...(hasProblems(p) ? ['hasProblems'] : []),
        ],
        hiddenPacket,
      }))
      for (const it of p.items || []) {
        const units = [it.units, it.unitsFull].filter(Boolean)
        add(itemId(kind, p.target, p.name, it.name), () => ({
          docType: 'item',
          kind,
          target: p.target,
          packet: p.name,
          name: it.name,
          // target + packet; the item name is already its own (boosted) field
          path: packetPath(p),
          description: it.description,
          desc: firstLine(it.description).slice(0, 160),
          dataType: it.derived
            ? it.readConversion?.convertedType || 'DERIVED'
            : it.dataType,
          units: units.join(', '),
          states: (it.states || []).map((s) => s.name).join(' '),
          packet_description: firstLine(p.description),
          flags: itemFlags(it, p, problems),
          hiddenPacket,
        }))
      }
    }
  }
  return docs
}

export function emptyFilters() {
  return {
    kinds: ['cmd', 'tlm'],
    targets: [],
    flags: [],
    dataTypes: [],
    showHidden: false,
  }
}

export function filtersActive(f) {
  return !!(f && (f.targets?.length || f.flags?.length || f.dataTypes?.length))
}

function makeFilter(f) {
  const kinds = new Set(f.kinds && f.kinds.length ? f.kinds : ['cmd', 'tlm'])
  const targets = f.targets && f.targets.length ? new Set(f.targets) : null
  const flags = f.flags || []
  const dataTypes =
    f.dataTypes && f.dataTypes.length ? new Set(f.dataTypes) : null
  const itemOnly = flags.some((f) => !PACKET_FLAGS.has(f)) || !!dataTypes
  return (r) => {
    if (!kinds.has(r.kind)) return false
    if (targets && !targets.has(r.target)) return false
    if (!f.showHidden && r.hiddenPacket) return false
    if (itemOnly && r.docType !== 'item') return false
    for (const fl of flags) if (!r.flags.includes(fl)) return false
    if (dataTypes && !dataTypes.has(r.dataType)) return false
    return true
  }
}

/**
 * Ranking tiers, highest first. Engineers usually type the start of a name,
 * so name matches always outrank description-only matches regardless of
 * BM25 score (which otherwise penalizes names like TEMP1 that are mentioned
 * in many other descriptions).
 *   4 exact path (handled separately)   3 exact name
 *   2 name starts with the query        1 a name part matches a query term
 *   0 anything else (description, units, states...)
 */
export function rankTier(hit, upperQ) {
  const name = String(hit.name).toUpperCase()
  if (name === upperQ) return 3
  if (name.startsWith(upperQ)) return 2
  const m = hit.match
  if (m) for (const term in m) if (m[term].includes('name')) return 1
  return 0
}

// Cheap comparators (no localeCompare): these run over up to 100k hits per keystroke.
const byScore = (a, b) => b.score - a.score
function byNameLength(a, b) {
  if (a.name.length !== b.name.length) return a.name.length - b.name.length
  if (a.name !== b.name) return a.name < b.name ? -1 : 1
  const pa = a.target + ' ' + a.packet
  const pb = b.target + ' ' + b.packet
  return pa < pb ? -1 : pa > pb ? 1 : 0
}

export const MIN_QUERY_LENGTH = 2

export class SearchEngine {
  constructor() {
    this.indexes = new Map() // target -> MiniSearch
  }

  /** Build the index for one target from search docs. */
  build(target, docs) {
    const ms = new MiniSearch(INDEX_OPTIONS)
    ms.addAll(docs)
    this.indexes.set(target, ms)
  }

  /** The index as JSON, for caching. */
  serialize(target) {
    return JSON.stringify(this.indexes.get(target))
  }

  /** Restore a target's index from its serialized form. */
  load(target, json) {
    this.indexes.set(target, MiniSearch.loadJSON(json, INDEX_OPTIONS))
  }

  remove(target) {
    this.indexes.delete(target)
  }

  clear() {
    this.indexes.clear()
  }

  /** Ids a pasted "TARGET PACKET ITEM" / "TARGET PACKET" string could refer to. */
  _exactCandidates(q) {
    const parts = q
      .replace(/^["'(]+|["')]+$/g, '')
      .trim()
      .split(/\s+/)
      .map((p) => p.toUpperCase())
    if (parts.length < 2 || parts.length > 3) return []
    const [target, packet, item] = parts
    return ['tlm', 'cmd'].map((kind) => ({
      target,
      id: itemId(kind, target, packet, item),
    }))
  }

  get documentCount() {
    let n = 0
    for (const ms of this.indexes.values()) n += ms.documentCount
    return n
  }

  /**
   * @param {string} query
   * @param {object} filters see emptyFilters()
   * @param {number} limit
   * @returns {{results: Array, total: number, exact: boolean}}
   */
  search(query, filters = emptyFilters(), limit = 500) {
    const q = (query || '').trim()
    const filter = makeFilter(filters)
    if (!q && !filtersActive(filters))
      return { results: [], total: 0, exact: false, tooShort: false }

    let results = []
    const seen = new Set()
    let exact = false

    // Pasted "TARGET PACKET ITEM" (or "TARGET PACKET") -> exact path lookup first
    if (q) {
      for (const { target, id } of this._exactCandidates(q)) {
        const ms = this.indexes.get(target)
        if (!ms || !ms.has(id)) continue
        const stored = ms.getStoredFields(id)
        if (stored && filter(stored)) {
          results.push({
            id,
            ...stored,
            score: Infinity,
            terms: [],
            match: {},
            exact: true,
          })
          seen.add(id)
          exact = true
        }
      }
    }

    const upperQ = q.toUpperCase()
    const buckets = [[], [], [], []] // by rankTier
    const runQuery = (fuzzy) => {
      const opts = { boost: BOOST, prefix: true, combineWith: 'AND', filter }
      if (fuzzy) opts.fuzzy = (term) => (term.length >= 5 ? 1 : false)
      // `seen` only holds exact-path hits (pass 1) or everything found so far (fuzzy pass)
      const dedupe = seen.size > 0
      for (const ms of this.indexes.values()) {
        const hits = q
          ? ms.search(q, opts)
          : ms.search(MiniSearch.wildcard, { filter })
        for (let i = 0; i < hits.length; i++) {
          const h = hits[i]
          if (dedupe && seen.has(h.id)) continue
          buckets[q ? rankTier(h, upperQ) : 0].push(h)
        }
      }
    }
    if (
      q &&
      q.replace(/[\s\p{P}\p{S}]+/gu, '').length < MIN_QUERY_LENGTH &&
      !results.length
    ) {
      return { results: [], total: 0, exact: false, tooShort: true }
    }
    runQuery(false)
    // Typos: only pay for fuzzy matching when exact/prefix matching found little
    const found = () =>
      results.length +
      buckets[0].length +
      buckets[1].length +
      buckets[2].length +
      buckets[3].length
    if (q && found() < 10 && q.length >= 5) {
      for (const b of buckets) for (const h of b) seen.add(h.id)
      runQuery(true)
    }

    const total = found()
    if (!q) {
      // Browsing by filter only: list matches in the same order as the tree
      buckets[0].sort((a, b) =>
        a.target < b.target ? -1 : a.target > b.target ? 1 : a.seq - b.seq,
      )
    }
    // Fill from the best tier down, sorting only the tiers that make the cut
    for (const tier of [3, 2, 1, 0]) {
      if (results.length >= limit) break
      const b = buckets[tier]
      if (q) b.sort(tier >= 2 ? byNameLength : byScore)
      for (const h of b) {
        if (results.length >= limit) break
        results.push(h)
      }
    }
    // strip non-cloneable / bulky fields before crossing the worker boundary
    results = results.map((r) => ({
      id: r.id,
      docType: r.docType,
      kind: r.kind,
      target: r.target,
      packet: r.packet,
      name: r.name,
      dataType: r.dataType,
      units: r.units,
      desc: r.desc,
      flags: r.flags,
      terms: r.terms,
      score: r.score === Infinity ? Number.MAX_VALUE : r.score,
      exact: !!r.exact,
    }))
    return { results, total, exact, tooShort: false }
  }
}
