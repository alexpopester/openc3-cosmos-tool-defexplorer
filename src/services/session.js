/*
 * Ties cached definitions to one COSMOS login. COSMOS gives tools no logout
 * event, so the tool remembers which login filled the cache and wipes it when
 * a different one opens the tool (see DefinitionStore.init).
 */
const SESSION_KEY = 'defexplorer.session'

/**
 * Identifies a login without storing its token. Enterprise tokens are JWTs that
 * refresh every few minutes but keep the same `sid`; Core's token is fixed.
 */
export function sessionId(token) {
  if (!token) return null
  try {
    const body = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { sid } = JSON.parse(atob(body))
    if (sid) return `sid:${sid}`
  } catch {
    /* not a JWT */
  }
  let h = 0x811c9dc5 // FNV-1a; crypto.subtle is missing on plain http
  for (let i = 0; i < token.length; i++)
    h = Math.imul(h ^ token.charCodeAt(i), 0x01000193)
  return `t:${(h >>> 0).toString(16)}`
}

/** Did a different login fill the cache? Call remember() once it is wiped. */
export function cacheSession(storage, token) {
  const id = sessionId(token)
  let saved = null
  try {
    saved = storage.getItem(SESSION_KEY)
  } catch {
    /* storage blocked: treat as a new login */
  }
  return {
    changed: id !== null && saved !== id,
    remember() {
      try {
        if (id !== null) storage.setItem(SESSION_KEY, id)
      } catch {
        /* ignore */
      }
    },
  }
}
