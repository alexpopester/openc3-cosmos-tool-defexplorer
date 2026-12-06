/*
 * Read-only access to the COSMOS JSON-RPC API.
 *
 * The tool never talks to OpenC3Api directly: everything goes through this
 * wrapper, which only exposes read methods. Method names follow COSMOS 7.x
 * (openc3/lib/openc3/api/{target,tlm,cmd}_api.rb).
 */
import { OpenC3Api } from '@openc3/js-common/services'

export const READ_METHODS = Object.freeze([
  'get_target_names',
  'get_target',
  'get_all_tlm',
  'get_all_cmds',
  'get_tlm',
  'get_cmd',
  'get_all_tlm_names',
  'get_all_cmd_names',
])

export class DefinitionApi {
  constructor(client = new OpenC3Api()) {
    this.client = client
  }
  _call(method, params, kwparams) {
    if (!READ_METHODS.includes(method))
      throw new Error(`DefExplorer: ${method} is not a read method`)
    return kwparams
      ? this.client.exec(method, params, kwparams)
      : this.client.exec(method, params)
  }
  /** Every packet name, hidden ones included, in the same (sorted) order as get_all_*. */
  getPacketNames(target, kind) {
    return this._call(
      kind === 'cmd' ? 'get_all_cmd_names' : 'get_all_tlm_names',
      [target],
      { hidden: true },
    )
  }
  getTargetNames() {
    return this._call('get_target_names', [])
  }
  getTarget(target) {
    return this._call('get_target', [target])
  }
  getAllTlm(target) {
    return this._call('get_all_tlm', [target])
  }
  getAllCmds(target) {
    return this._call('get_all_cmds', [target])
  }
  getTlm(target, packet) {
    return this._call('get_tlm', [target, packet])
  }
  getCmd(target, command) {
    return this._call('get_cmd', [target, command])
  }
}

export function currentScope() {
  return (typeof window !== 'undefined' && window.openc3Scope) || 'DEFAULT'
}

/* global OpenC3Auth */
/**
 * COSMOS's auth object. auth.js declares it with `let` in a classic script, so
 * it is a global binding but NOT window.OpenC3Auth (checked on 7.4.1 Core).
 * Built-in tools use the bare name; window is a fallback (the dev harness).
 */
export function openc3Auth() {
  try {
    if (typeof OpenC3Auth !== 'undefined') return OpenC3Auth
  } catch {
    /* not declared */
  }
  return typeof window !== 'undefined' ? window.OpenC3Auth : undefined
}

/** Username for the cache key. Enterprise exposes it through OpenC3Auth; Core has a single user. */
export function currentUser() {
  try {
    const auth = openc3Auth()
    const u = auth && typeof auth.user === 'function' ? auth.user() : null
    return (u && (u.preferred_username || u.username || u.name)) || 'anonymous'
  } catch {
    return 'anonymous'
  }
}
