#!/usr/bin/env node
/*
 * Writes prebuilt.sha256: the fingerprint of the sources tools/ was built from.
 * `rake build` (run by COSMOS, which has no Node) refuses to package tools/
 * unless this matches, so the gem never ships stale code.
 *
 * Must match `source_fingerprint` in the Rakefile byte for byte:
 * every file under src/ plus package.json, pnpm-lock.yaml and vite.config.js,
 * sorted by path, each fed as "<path>\0<content with CRLF -> LF>\0".
 *
 *   node scripts/stamp.mjs           write prebuilt.sha256 (pnpm build does this)
 *   node scripts/stamp.mjs --check   exit 1 if prebuilt.sha256 is out of date
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const STAMP = join(root, 'prebuilt.sha256')

// Like Ruby's Dir.glob of src (every file below it): files only, dotfiles skipped
function walk(dir) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else if (e.isFile()) out.push(p)
  }
  return out
}

export function sourceFingerprint() {
  const files = walk(join(root, 'src')).map((p) => relative(root, p))
  files.push('package.json', 'pnpm-lock.yaml', 'vite.config.js')
  // Ruby sorts strings by bytes; compare UTF-8 bytes to match for any path
  files.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  const hash = createHash('sha256')
  for (const f of files) {
    const content = readFileSync(join(root, f))
      .toString('latin1')
      .replace(/\r\n/g, '\n')
    hash.update(Buffer.from(f + '\0'))
    hash.update(Buffer.from(content, 'latin1'))
    hash.update(Buffer.from('\0'))
  }
  return hash.digest('hex')
}

const fingerprint = sourceFingerprint()
if (process.argv.includes('--check')) {
  const saved = existsSync(STAMP) ? readFileSync(STAMP, 'utf8').trim() : ''
  if (saved !== fingerprint) {
    console.error(
      'prebuilt.sha256 is out of date: run `pnpm build` and commit tools/ and prebuilt.sha256.',
    )
    process.exit(1)
  }
  console.log('prebuilt.sha256 matches the sources')
} else {
  writeFileSync(STAMP, fingerprint + '\n')
  console.log(`prebuilt.sha256 written (${fingerprint.slice(0, 12)}…)`)
}
