/*
 * Stand-in for '@openc3/js-common/services' in the standalone dev harness,
 * e2e tests and unit tests. Serves the demo fixtures through the same
 * exec(method, params) interface as the real OpenC3Api.
 *
 * URL options (harness): ?stress=1  add the 100k-item STRESS target
 *                        ?latency=ms  simulated API latency (default 40)
 *                        ?denied=INST2,EXAMPLE  simulate Enterprise role denial
 *                        ?fail=INST2,EXAMPLE  those targets' telemetry request gets no response
 *                        ?bad=INST  adds an INST telemetry packet that can't be read
 */
import { demoTargets } from '../../tests/fixtures/demo.js'
import { generateStressTarget } from '../../tests/stress/stressTarget.js'

const READ = new Set([
  'get_target_names',
  'get_target',
  'get_all_tlm',
  'get_all_cmds',
  'get_tlm',
  'get_cmd',
  'get_all_tlm_names',
  'get_all_cmd_names',
])

function params() {
  try {
    return new URLSearchParams(globalThis.location?.search || '')
  } catch {
    return new URLSearchParams('')
  }
}

/** Record main-thread time spent in the mock itself so perf tests can discount it. */
function busy(fn) {
  const start = globalThis.performance ? performance.now() : 0
  try {
    return fn()
  } finally {
    if (globalThis.window) {
      window.__mockBusy = window.__mockBusy || []
      window.__mockBusy.push([start, performance.now()])
    }
  }
}

export class MockBackend {
  constructor({ stress = false, latency = 0, denied = [], noReply = [] } = {}) {
    this.targets = demoTargets()
    if (stress) this.targets.STRESS = busy(() => generateStressTarget())
    this.latency = latency
    this.denied = new Set(denied)
    this.noReply = new Set(noReply)
    this.calls = []
    this._json = new Map() // serialized responses; parsing them mirrors what axios does
  }
  /** Simulate a plugin update that changes a target's definition. */
  bumpTarget(name, mutate) {
    const t = this.targets[name]
    t.target = {
      ...t.target,
      id: t.target.id + '+',
      updated_at: t.target.updated_at + 1,
    }
    if (mutate) mutate(t)
    this._json.clear()
  }
  addTarget(name, data) {
    this.targets[name] = data
    this._json.clear()
  }
  removeTarget(name) {
    delete this.targets[name]
    this._json.clear()
  }
  /** Fresh copy of a response, like a real JSON-RPC round trip (BigInts survive as such). */
  _respond(key, value) {
    if (value === undefined || value === null) return null
    let json = this._json.get(key)
    if (json === undefined) {
      json = busy(() =>
        JSON.stringify(value, (k, v) =>
          typeof v === 'bigint' ? { $bigint: v.toString() } : v,
        ),
      )
      this._json.set(key, json)
    }
    return busy(() =>
      JSON.parse(json, (k, v) =>
        v && typeof v === 'object' && typeof v.$bigint === 'string'
          ? BigInt(v.$bigint)
          : v,
      ),
    )
  }
  async exec(method, p = [], kw = {}) {
    this.calls.push({ method, params: p })
    if (this.latency) await new Promise((r) => setTimeout(r, this.latency))
    if (!READ.has(method)) throw new Error(`Mock: unexpected method ${method}`)
    const name = p[0] && String(p[0]).toUpperCase()
    if (name && this.denied.has(name)) {
      const e = new Error(`User not authorized for 'tlm' permission on ${name}`)
      e.name = 'OpenC3::AuthError'
      throw e
    }
    if (
      (method === 'get_all_tlm' || method === 'get_tlm') &&
      this.noReply.has(name)
    ) {
      // What the real OpenC3Api throws on a timeout or lost connection
      const e = new Error('Request error, no response received')
      e.name = 'Request error'
      throw e
    }
    const t = name ? this.targets[name] : null
    // COSMOS's get_all_*_names rescue "does not exist" and return []
    if (name && !t && /^get_all_\w+_names$/.test(method)) return []
    if (name && !t) throw new Error(`Target '${name}' does not exist`)
    switch (method) {
      case 'get_all_tlm_names':
      case 'get_all_cmd_names':
        return (method === 'get_all_tlm_names' ? t.tlm : t.cmd)
          .filter((pk) => kw.hidden || !pk.hidden)
          .map((pk) => pk.packet_name)
      case 'get_target_names':
        return Object.keys(this.targets).sort()
      case 'get_target':
        return this._respond(`${name}|target`, t.target)
      case 'get_all_tlm':
        return this._respond(`${name}|tlm`, t.tlm)
      case 'get_all_cmds':
        return this._respond(`${name}|cmd`, t.cmd)
      case 'get_tlm':
      case 'get_cmd': {
        const list = method === 'get_tlm' ? t.tlm : t.cmd
        const pk = list.find(
          (x) => x.packet_name === String(p[1]).toUpperCase(),
        )
        if (!pk) throw new Error(`Packet '${name} ${p[1]}' does not exist`)
        return this._respond(`${name}|${method}|${pk.packet_name}`, pk)
      }
    }
  }
}

let shared = null
export function mockBackend() {
  if (!shared) {
    const q = params()
    shared = new MockBackend({
      stress: q.has('stress'),
      latency: Number(q.get('latency') ?? (globalThis.window ? 40 : 0)),
      denied: (q.get('denied') || '').split(',').filter(Boolean),
      noReply: (q.get('fail') || '').split(',').filter(Boolean),
    })
    const bad = shared.targets[q.get('bad')]
    if (bad) bad.tlm.push({ packet_name: 'BROKEN', items: 5 })
    if (globalThis.window) window.__defexplorerMock = shared
  }
  return shared
}

export class OpenC3Api {
  exec(method, params, kwparams) {
    return mockBackend().exec(method, params, kwparams)
  }
}
