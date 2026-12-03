#!/usr/bin/env node
/* Node benchmark of the phases that run on the stress target. node tests/stress/bench.js */
import { generateStressTarget } from './stressTarget.js'
import { normalizeTarget } from '../../src/services/defs.js'
import {
  SearchEngine,
  buildDocs,
  emptyFilters,
} from '../../src/services/search.js'

const t = (label, fn) => {
  const s = performance.now()
  const r = fn()
  console.log(
    label.padEnd(34),
    (performance.now() - s).toFixed(1).padStart(8),
    'ms',
  )
  return r
}
const raw = t('generate', () => generateStressTarget())
t('structuredClone raw', () => structuredClone(raw))
const json = t('JSON.stringify raw', () => JSON.stringify(raw))
console.log(
  'raw JSON size MB'.padEnd(34),
  (json.length / 1e6).toFixed(1).padStart(8),
)
t('JSON.parse raw', () => JSON.parse(json))
const defs = t('normalizeTarget', () => normalizeTarget('STRESS', raw, 'x'))
t('structuredClone normalized', () => structuredClone(defs))
const docs = t('buildDocs', () => buildDocs(defs))
const eng = new SearchEngine()
t('index build', () => eng.build('STRESS', docs))
const ser = t('index serialize', () => eng.serialize('STRESS'))
console.log(
  'index JSON size MB'.padEnd(34),
  (ser.length / 1e6).toFixed(1).padStart(8),
)
const e2 = new SearchEngine()
t('index loadJSON', () => e2.load('STRESS', ser))
for (const q of [
  'VOLT',
  'PWR_TEMP1',
  'pressure sensor',
  'sensor',
  'NOMINAL',
  'THERM_PKT_052',
  'V',
  'P',
  'xyzzy',
  'presure',
]) {
  eng.search(q, emptyFilters())
  t(`search "${q}"`, () => eng.search(q, emptyFilters()))
}
