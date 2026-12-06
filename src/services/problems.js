/*
 * Explains why a target failed to load: which step, how long it took, where,
 * the raw error, and a plain-language reason.
 */
/* global __TOOL_VERSION__ */
export const TOOL_VERSION =
  typeof __TOOL_VERSION__ === 'undefined' ? 'dev' : __TOOL_VERSION__

// OpenC3Api gives up on a request after 60 s and reports only "no response"
const CLIENT_TIMEOUT_MS = 60000
const MAX_ERROR = 1000

export const STEPS = {
  info: 'Asking COSMOS about the target',
  cmd: 'Downloading commands',
  tlm: 'Downloading telemetry',
  restore: 'Reading the copy saved in this browser',
  read: 'Reading the definitions',
  index: 'Preparing search',
}
const REQUESTS = { info: 'get_target', cmd: 'get_all_cmds', tlm: 'get_all_tlm' }

export const errorMessage = (e) => String((e && e.message) || e)

export const isDenied = (msg) =>
  /not authorized|unauthorized|forbidden|permission/i.test(msg)

function explain(step, message, ms) {
  if (REQUESTS[step]) {
    if (/no response received|network error|timeout/i.test(message)) {
      return ms >= CLIENT_TIMEOUT_MS - 1000
        ? 'COSMOS took longer than 60 seconds to send the data, so the request was stopped. The target may be too big, or the server may be busy.'
        : 'The connection was lost before COSMOS finished sending the data.'
    }
    if (/non-JSON response/i.test(message))
      return "The reply couldn't be read as JSON. It may be an error page, be cut off, or hold a value the COSMOS browser code can't read. The start of it is shown below."
    if (/reading 'data'|reading 'error'|reading 'class'/.test(message))
      return "COSMOS sent an error in a form its browser code couldn't read. The server may have run out of memory or restarted."
    if (isDenied(message)) return "Your role can't read this."
    if (/does not exist/i.test(message))
      return 'COSMOS says this does not exist. The target may have just been removed.'
    return 'COSMOS reported an error.'
  }
  if (step === 'restore')
    return "The copy saved in this browser couldn't be read. Use Refresh to download it again."
  if (/duplicate ID/i.test(message))
    return 'Two definitions have the same name, so search could not be prepared.'
  if (/worker/i.test(message))
    return 'The background search program stopped. The browser may have run out of memory.'
  return "Definition Explorer couldn't handle one of the definitions. This is a bug in Definition Explorer."
}

/** "... [at tlm|T|P|A]" or "duplicate ID tlm|T|P|A" -> "tlm T P A" */
function placeIn(message) {
  const m =
    message.match(/ \[at (.+)\]$/s) || message.match(/duplicate ID (.+)$/s)
  return m ? m[1].split('|').join(' ') : ''
}

export function describeProblem({ step, error, ms, where }) {
  const full = errorMessage(error)
  const message = full.replace(/ \[at .+\]$/s, '')
  const name = error && error.name
  const label = name && name !== 'Error' ? `${name}: ${message}` : message
  return {
    step,
    stepLabel: STEPS[step] || step,
    // Big targets are downloaded packet by packet (get_tlm / get_cmd)
    request: (error && error.request) || REQUESTS[step] || '',
    ms: Math.round(ms || 0),
    where: where || (error && error.where) || placeIn(full),
    reason: explain(step, message, ms),
    message: full,
    error:
      label.length > MAX_ERROR
        ? label.slice(0, MAX_ERROR) + '… (cut short)'
        : label,
  }
}

export const seconds = (ms) => (ms / 1000).toFixed(1) + ' s'

/** Plain text for the copy button. Never includes tokens or whole replies. */
export function problemReport(target, problem) {
  const lines = [
    `Definition Explorer ${TOOL_VERSION}`,
    `Target: ${target}`,
    `When: ${problem.when}`,
    `Loaded: ${problem.loaded}`,
  ]
  for (const p of problem.list) {
    lines.push('', `Step: ${p.stepLabel}${p.request ? ` (${p.request})` : ''}`)
    if (p.where) lines.push(`Where: ${p.where}`)
    lines.push(
      `Time: ${seconds(p.ms)}`,
      `Reason: ${p.reason}`,
      `Error: ${p.error}`,
    )
  }
  return lines.join('\n')
}
