/* Small UI helpers: clipboard and search-term highlighting. */

/**
 * Copy text. navigator.clipboard needs a secure context, and COSMOS is often
 * served over plain http on a lab network, so fall back to execCommand.
 */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through */
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.top = '-1000px'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(ta)
  return ok
}

/**
 * COSMOS serves any /tools path ending in ".xyz" as a file, so a link to a
 * packet or item with a dot in its name would 404. A trailing slash avoids it.
 */
export function linkSafePath(path) {
  return /\.[a-zA-Z0-9]+$/.test(path) ? path + '/' : path
}

/** Height that fills the window down to the COSMOS footer without page scroll. */
export function toolHeight({
  top,
  viewport,
  footerTop = viewport,
  padding = 0,
}) {
  return Math.max(400, Math.min(viewport, footerTop) - top - padding)
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** HTML-escaped text with every occurrence of the given terms wrapped in <mark>. */
export function highlight(text, terms) {
  const s = String(text ?? '')
  const list = (terms || []).filter((t) => t && t.length > 0)
  if (!list.length) return escapeHtml(s)
  const re = new RegExp(
    '(' +
      [...new Set(list.map((t) => t.toLowerCase()))]
        .sort((a, b) => b.length - a.length)
        .map(escapeRegex)
        .join('|') +
      ')',
    'gi',
  )
  let out = ''
  let last = 0
  for (const m of s.matchAll(re)) {
    out +=
      escapeHtml(s.slice(last, m.index)) +
      '<mark>' +
      escapeHtml(m[0]) +
      '</mark>'
    last = m.index + m[0].length
    if (m[0].length === 0) break
  }
  return out + escapeHtml(s.slice(last))
}

export function debounce(fn, ms) {
  let t = null
  const d = (...args) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
  d.cancel = () => clearTimeout(t)
  return d
}
