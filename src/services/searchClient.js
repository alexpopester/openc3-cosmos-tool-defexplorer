/*
 * Promise interface to the index backend: in a web worker normally, on the
 * main thread when workers are unavailable (unit tests, or a CSP that blocks
 * blob: workers). Both expose the same async methods (see BACKEND_OPS).
 */
import { IndexBackend, BACKEND_OPS } from './indexBackend.js'

class WorkerClient {
  constructor(worker) {
    this.mode = 'worker'
    this.worker = worker
    this.seq = 0
    this.pending = new Map()
    worker.onmessage = (e) => {
      const { id, result, error } = e.data
      const p = this.pending.get(id)
      if (!p) return
      this.pending.delete(id)
      if (error) p.reject(new Error(error))
      else p.resolve(result)
    }
    worker.onerror = (e) => {
      for (const p of this.pending.values())
        p.reject(new Error(e.message || 'Indexer worker error'))
      this.pending.clear()
    }
    for (const op of BACKEND_OPS) this[op] = (...args) => this._send(op, args)
  }
  _send(op, args) {
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage({ id, op, args })
    })
  }
  terminate() {
    this.worker.terminate()
  }
}

class LocalClient {
  constructor(opts) {
    this.mode = 'main-thread'
    this.backend = new IndexBackend(opts)
    for (const op of BACKEND_OPS)
      this[op] = async (...args) => this.backend[op](...args)
  }
  terminate() {}
}

/**
 * @param {object} opts
 * @param {boolean} opts.forceLocal  skip the worker (tests)
 * @param {IDBFactory} opts.indexedDB  override (tests); null disables IndexedDB
 */
export async function createSearchClient({
  forceLocal = false,
  indexedDB,
} = {}) {
  if (!forceLocal && typeof Worker !== 'undefined') {
    try {
      // Inlined as a blob so it works wherever COSMOS serves the tool's assets
      const { default: IndexerWorker } =
        await import('../workers/indexer.js?worker&inline')
      const client = new WorkerClient(new IndexerWorker())
      // Smoke test: a CSP that blocks blob: workers fails here
      await Promise.race([
        client.count(),
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error('worker timeout')), 3000),
        ),
      ])
      return client
    } catch {
      // fall through to main-thread
    }
  }
  return new LocalClient({ indexedDB })
}
