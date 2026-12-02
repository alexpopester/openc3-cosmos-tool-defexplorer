#!/usr/bin/env node
/*
 * Writes the stress target as JSON (get_all_tlm / get_all_cmds shape), e.g. to
 * replay against the tool or to inspect. The standalone dev harness generates
 * the same target in-browser with ?stress=1.
 *
 *   node tests/stress/generate_stress_target.js [out.json] [packets] [itemsPerPacket]
 */
import { writeFileSync } from 'node:fs'
import { generateStressTarget } from './stressTarget.js'

const [out = 'stress_target.json', packets = '500', items = '200'] =
  process.argv.slice(2)
const t = generateStressTarget({
  packets: Number(packets),
  itemsPerPacket: Number(items),
})
writeFileSync(out, JSON.stringify(t))
const n = [...t.cmd, ...t.tlm].reduce((a, p) => a + p.items.length, 0)
console.log(`Wrote ${out}: ${t.cmd.length + t.tlm.length} packets, ${n} items`)
