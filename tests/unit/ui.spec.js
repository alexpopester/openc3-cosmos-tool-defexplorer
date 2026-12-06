import { describe, it, expect } from 'vitest'
import {
  highlight,
  escapeHtml,
  linkSafePath,
  toolHeight,
} from '@/services/ui.js'

describe('highlight', () => {
  it('escapes HTML in definitions (descriptions come from target files)', () => {
    expect(highlight('<img src=x onerror=alert(1)> temp', ['temp'])).toBe(
      '&lt;img src=x onerror=alert(1)&gt; <mark>temp</mark>',
    )
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;')
  })
  it('marks every term case-insensitively, longest first', () => {
    expect(highlight('TEMP1 temperature', ['temp', 'temp1'])).toBe(
      '<mark>TEMP1</mark> <mark>temp</mark>erature',
    )
  })
  it('escapes regex characters in terms', () => {
    expect(highlight('P</5|\\>', ['p</5|\\>'])).toBe(
      '<mark>P&lt;/5|\\&gt;</mark>',
    )
  })
})

describe('linkSafePath', () => {
  it('ends paths that look like a file with a slash', () => {
    expect(linkSafePath('/tools/defexplorer/tlm/INST2/PARAMS.PKT')).toBe(
      '/tools/defexplorer/tlm/INST2/PARAMS.PKT/',
    )
    expect(linkSafePath('/tools/defexplorer/tlm/I/P/A.B.C1')).toBe(
      '/tools/defexplorer/tlm/I/P/A.B.C1/',
    )
  })
  it('leaves other paths alone', () => {
    for (const p of [
      '/tools/defexplorer/tlm/INST/ADCS/Q2',
      '/tools/defexplorer/tlm/INST2/PARAMS.PKT/VALUE1',
      '/tools/defexplorer/tlm/INST2/PARAMS.PKT/',
    ])
      expect(linkSafePath(p)).toBe(p)
  })
})

describe('toolHeight', () => {
  it('stops above the footer, inside the container padding', () => {
    expect(
      toolHeight({ top: 112, viewport: 900, footerTop: 867, padding: 16 }),
    ).toBe(739)
  })
  it('uses the window when there is no footer', () => {
    expect(toolHeight({ top: 100, viewport: 900 })).toBe(800)
  })
  it('never gets too small to use', () => {
    expect(toolHeight({ top: 112, viewport: 300, footerTop: 267 })).toBe(400)
  })
})
