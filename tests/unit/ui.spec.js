import { describe, it, expect } from 'vitest'
import { highlight, escapeHtml } from '@/services/ui.js'

describe('highlight', () => {
  it('escapes HTML in definitions (descriptions come from target files)', () => {
    expect(highlight('<img src=x onerror=alert(1)> temp', ['temp'])).toBe(
      '&lt;img src=x onerror=alert(1)&gt; <mark>temp</mark>',
    )
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;')
  })
  it('marks every term case-insensitively, longest first', () => {
    expect(highlight('TEMP1 temperature', ['temp', 'temp1'])).toBe('<mark>TEMP1</mark> <mark>temp</mark>erature')
  })
  it('escapes regex characters in terms', () => {
    expect(highlight('P</5|\\>', ['p</5|\\>'])).toBe('<mark>P&lt;/5|\\&gt;</mark>')
  })
})
