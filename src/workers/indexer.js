/*
 * Web worker owning the search indexes and the IndexedDB cache, so building
 * 100k-item indexes, searching them and (de)serializing cached targets never
 * block the UI thread. See services/indexBackend.js for the operations.
 *
 * Messages in:  { id, op, args: [] }    Messages out: { id, result } | { id, error }
 */
import { IndexBackend, BACKEND_OPS } from '../services/indexBackend.js'

const backend = new IndexBackend()

self.onmessage = async (e) => {
  const { id, op, args } = e.data
  try {
    if (!BACKEND_OPS.includes(op)) throw new Error(`Unknown op ${op}`)
    const result = await backend[op](...(args || []))
    self.postMessage({ id, result })
  } catch (err) {
    self.postMessage({
      id,
      error: String(err && err.message ? err.message : err),
    })
  }
}
