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
])

export class DefinitionApi {
  constructor(client = new OpenC3Api()) {
    this.client = client
  }
  _call(method, params) {
    if (!READ_METHODS.includes(method))
      throw new Error(`DefExplorer: ${method} is not a read method`)
    return this.client.exec(method, params)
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

/** Username for the cache key. Enterprise exposes it through OpenC3Auth; Core has a single user. */
export function currentUser() {
  try {
    const auth = typeof window !== 'undefined' ? window.OpenC3Auth : undefined
    const u = auth && typeof auth.user === 'function' ? auth.user() : null
    return (u && (u.preferred_username || u.username || u.name)) || 'anonymous'
  } catch {
    return 'anonymous'
  }
}
