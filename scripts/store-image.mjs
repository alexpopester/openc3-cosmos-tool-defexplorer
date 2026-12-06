#!/usr/bin/env node
/*
 * Makes public/store_img.png, the OpenC3 Store cover image, from the standalone
 * harness (demo definitions only, so no real target shows up): INST
 * HEALTH_STATUS in the layout view with TEMP1 open.
 *
 *   pnpm store-image          (needs a Chromium: CHROME_PATH, set by `nix develop`,
 *                              or `npx playwright install chromium`)
 */
import { build, preview } from 'vite'
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const config = join(root, 'vite.standalone.config.js')
const out = join(root, 'public', 'store_img.png')
const WIDTH = 1200
const HEIGHT = 630
const SCALE = 0.75 // render the tool at 1600x840 CSS pixels, save at 1200x630

await build({ configFile: config, logLevel: 'warn' })
const server = await preview({
  configFile: config,

  preview: { port: 5181, strictPort: true },
  logLevel: 'warn',
})
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
try {
  const page = await browser.newPage({
    viewport: { width: WIDTH / SCALE, height: HEIGHT / SCALE },
    deviceScaleFactor: SCALE,
    colorScheme: 'dark',
  })
  await page.addInitScript(() =>
    localStorage.setItem('defexplorer.packetView', 'layout'),
  )
  await page.goto(new URL('tlm/INST/HEALTH_STATUS/TEMP1?latency=0', base).href)
  await page
    .locator('[data-test=status]')
    .waitFor({ state: 'attached', timeout: 30_000 })
  await page.waitForFunction(() =>
    document.querySelector('[data-test=status]')?.getAttribute('data-load-ms'),
  )
  // Size the window so the tool alone, from the search box down to its status
  // bar (without the harness's header and footer), is exactly 1600x840
  const bounds = () =>
    page.evaluate(() => {
      const search = document.querySelector('[data-test=search]')
      const status = document.querySelector('[data-test=status]')
      const top = Math.floor(search.getBoundingClientRect().top) - 12
      return {
        top,
        height: Math.ceil(status.getBoundingClientRect().bottom) - top,
      }
    })
  let { top, height } = await bounds()
  for (let i = 0; i < 3 && height !== HEIGHT / SCALE; i++) {
    const vp = page.viewportSize()
    await page.setViewportSize({
      width: vp.width,
      height: vp.height + HEIGHT / SCALE - height,
    })
    await page.waitForTimeout(400) // the tool resizes to the window
    ;({ top, height } = await bounds())
  }
  await page.waitForTimeout(600) // virtual lists render
  mkdirSync(dirname(out), { recursive: true })
  await page.screenshot({
    path: out,
    clip: { x: 0, y: top, width: WIDTH / SCALE, height: HEIGHT / SCALE },
  })
  console.log(`Wrote ${out} (${WIDTH}x${HEIGHT})`)
} finally {
  await browser.close()
  await server.close()
}
