// Phase 1 acceptance criteria, against the standalone harness + demo fixtures.
import { test, expect } from '@playwright/test'
import { demoTargets } from '../fixtures/demo.js'

const READ_METHODS = [
  'get_target_names',
  'get_target',
  'get_all_tlm',
  'get_all_cmds',
  'get_tlm',
  'get_cmd',
  'get_all_tlm_names',
  'get_all_cmd_names',
]

async function open(page, path = '', query = '') {
  await page.goto(path + (query ? '?' + query : ''))
  await loaded(page)
}

/** Wait until every target has finished loading (status bar exposes the load time). */
async function loaded(page) {
  await expect(page.locator('[data-test=status]')).toHaveAttribute(
    'data-load-ms',
    /\d+/,
    { timeout: 30_000 },
  )
}

const search = (page) => page.locator('[data-test=search] input')
const treeRow = (page, key) => page.locator(`.tree-row[data-key="${key}"]`)

async function expandTree(page, keys) {
  for (const key of keys) {
    const row = treeRow(page, key)
    await row.scrollIntoViewIfNeeded()
    const twisty = row.locator('.twisty')
    if ((await twisty.getAttribute('class')).includes('mdi-chevron-right'))
      await twisty.click()
  }
}

async function clipboard(page) {
  return page.evaluate(() => navigator.clipboard.readText())
}

test('every target and packet in the demo appears in the tree, for commands and telemetry', async ({
  page,
}) => {
  await open(page)
  const demo = demoTargets()
  for (const [target, data] of Object.entries(demo)) {
    for (const kind of ['cmd', 'tlm']) {
      await page.goto(`./?`) // reset tree state
      await loaded(page)
      await expandTree(page, [`t|${target}`, `g|${target}|${kind}`])
      for (const pkt of data[kind].filter((p) => !p.hidden)) {
        await expect(
          treeRow(page, `p|${kind}|${target}|${pkt.packet_name}`),
        ).toHaveCount(1)
      }
    }
  }
  // items of a packet show when expanded
  await expandTree(page, ['t|INST', 'g|INST|tlm', 'p|tlm|INST|HEALTH_STATUS'])
  await expect(treeRow(page, 'i|tlm|INST|HEALTH_STATUS|TEMP1')).toHaveCount(1)
})

test('searching TEMP returns all TEMP items in INST and INST2, names ranked above description-only matches', async ({
  page,
}) => {
  await open(page)
  await search(page).fill('TEMP')
  const rows = page.locator('[data-test=results] .result')
  await expect(rows.first()).toBeVisible()
  const texts = await rows.locator('.line1 .path').allInnerTexts()
  for (const t of ['INST', 'INST2'])
    for (const n of ['TEMP1', 'TEMP2', 'TEMP3', 'TEMP4'])
      expect(texts).toContain(`${t} HEALTH_STATUS ${n}`)
  const nameHit = (t) =>
    t
      .split(' ')
      .slice(-1)[0]
      .split(/[^A-Z0-9]/)
      .some((part) => part.startsWith('TEMP'))
  const firstDesc = texts.findIndex((t) => !nameHit(t))
  const lastName = texts.map(nameHit).lastIndexOf(true)
  expect(firstDesc === -1 || lastName < firstDesc).toBe(true)
})

test('keyboard: / focuses search, arrows move, Enter opens the detail, Esc clears', async ({
  page,
}) => {
  await open(page)
  await page.locator('.pane.right').click()
  await page.keyboard.press('/')
  await expect(search(page)).toBeFocused()
  await page.keyboard.type('GROUND1')
  await expect(page.locator('[data-test=result-0]')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-test=detail-name]')).toContainText(
    'GROUND1STATUS',
  )
  await page.keyboard.press('Escape')
  await expect(search(page)).toHaveValue('')
})

test('pasted TARGET PACKET ITEM is an exact lookup', async ({ page }) => {
  await open(page)
  await search(page).fill('INST2 HEALTH_STATUS TEMP3')
  await expect(page.locator('[data-test=result-0] .path')).toHaveText(
    'INST2 HEALTH_STATUS TEMP3',
  )
  await search(page).press('Enter')
  await expect(page).toHaveURL(/\/tlm\/INST2\/HEALTH_STATUS\/TEMP3$/)
})

test('detail pane shows states, every limits set and the polynomial equation', async ({
  page,
}) => {
  await open(page, 'tlm/INST/HEALTH_STATUS/TEMP1')
  const d = page.locator('[data-test=detail]')
  await expect(d.locator('[data-test=detail-name]')).toHaveText(
    'INST HEALTH_STATUS TEMP1',
  )
  await expect(d.locator('[data-test=equation]').first()).toHaveText(
    'y = -100 + 0.00305x',
  )
  await expect(d.locator('[data-test=limits-DEFAULT]')).toContainText('-80')
  await expect(d.locator('[data-test=limits-DEFAULT]')).toContainText(
    '-20 … 20',
  )
  await expect(d.locator('[data-test=limits-TVAC]')).toContainText('-30')
  await expect(d.locator('[data-test=limits]')).toContainText(
    'ExampleLimitsResponse',
  )

  await open(page, 'tlm/INST/HEALTH_STATUS/GROUND1STATUS')
  const states = page.locator('[data-test=states]')
  await expect(states).toContainText('CONNECTED')
  await expect(states).toContainText('UNAVAILABLE')
  await expect(states).toContainText('GREEN')

  await open(page, 'cmd/INST/COLLECT/DURATION')
  const p = page.locator('[data-test=parameter]')
  await expect(p).toContainText('Minimum')
  await expect(p).toContainText('10')
})

test('copy buttons produce ready-to-run snippets', async ({ page }) => {
  await open(page, 'tlm/INST/HEALTH_STATUS/TEMP1')
  await page.locator('[data-test=copy-tlm]').click()
  expect(await clipboard(page)).toBe('tlm("INST HEALTH_STATUS TEMP1")')
  await page.locator('[data-test=copy-wait-check]').click()
  expect(await clipboard(page)).toBe(
    'wait_check("INST HEALTH_STATUS TEMP1 > 0", 10)',
  )
  await page.locator('[data-test=copy-path]').click()
  expect(await clipboard(page)).toBe('INST HEALTH_STATUS TEMP1')

  await open(page, 'cmd/INST/COLLECT/TYPE')
  await page.locator('[data-test=detail] [data-test=copy-cmd]').click()
  expect(await clipboard(page)).toBe(
    `cmd("INST COLLECT with TYPE 'NORMAL', DURATION 1.0, OPCODE 171, TEMP 0.0")`,
  )
  // hazardous variant only behind the explicit menu choice
  await page.locator('[data-test=detail] [data-test=copy-cmd-more]').click()
  await page.locator('[data-test=copy-cmd-no-hazardous]').click()
  expect(await clipboard(page)).toBe(
    `cmd_no_hazardous_check("INST COLLECT with TYPE 'NORMAL', DURATION 1.0, OPCODE 171, TEMP 0.0")`,
  )
})

test('a deep link opened in a new tab lands on the same item', async ({
  page,
  context,
}) => {
  await open(page)
  await search(page).fill('Quaternion param 2')
  await page.locator('[data-test=result-0]').click()
  await expect(page.locator('[data-test=detail-name]')).toContainText('Q2')
  await page.locator('[data-test=copy-link]').click()
  const link = await clipboard(page)
  expect(link).toMatch(/\/tools\/defexplorer\/tlm\/INST2?\/ADCS\/Q2$/)
  const tab = await context.newPage()
  await tab.goto(link)
  await expect(tab.locator('[data-test=detail-name]')).toContainText('ADCS Q2')
  await expect(tab.locator('.tree-row.selected')).toContainText('Q2')
})

test('item names with special characters deep-link correctly', async ({
  page,
}) => {
  await open(page)
  await search(page).fill('Test weird characters')
  const row = page
    .locator('[data-test=results] .result', { hasText: 'P</5|\\>' })
    .first()
  await row.click()
  await expect(page.locator('[data-test=detail-name]')).toContainText(
    'P</5|\\>',
  )
  await page.reload()
  await expect(page.locator('[data-test=detail-name]')).toContainText(
    'P</5|\\>',
  )
})

test('a plugin update refreshes the changed target on window focus (after one minute) without a manual refresh', async ({
  page,
}) => {
  await page.clock.install()
  await open(page, 'tlm/INST/ADCS')
  await expect(page.locator('[data-test=packet-view]')).toContainText(
    'Position and attitude data',
  )
  await page.evaluate(() =>
    window.__defexplorerMock.bumpTarget('INST', (t) => {
      t.tlm.find((p) => p.packet_name === 'ADCS').description =
        'Position and attitude data (v2)'
    }),
  )
  // within a minute: focus does nothing
  await page.clock.fastForward('00:20')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(300)
  await expect(page.locator('[data-test=packet-view]')).not.toContainText(
    '(v2)',
  )
  // after a minute: focus rechecks stamps and reloads INST only
  await page.clock.fastForward('01:00')
  const before = await page.evaluate(
    () =>
      window.__defexplorerMock.calls.filter((c) => c.method === 'get_all_tlm')
        .length,
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('[data-test=packet-view]')).toContainText('(v2)', {
    timeout: 10_000,
  })
  const calls = await page.evaluate(() =>
    window.__defexplorerMock.calls
      .filter((c) => c.method === 'get_all_tlm')
      .map((c) => c.params[0]),
  )
  expect(calls.slice(before)).toEqual(['INST'])
})

test('second visit is served from the IndexedDB cache', async ({ page }) => {
  await open(page)
  await page.reload()
  await loaded(page)
  const fetched = await page.evaluate(
    () =>
      window.__defexplorerMock.calls.filter((c) =>
        c.method.startsWith('get_all_'),
      ).length,
  )
  expect(fetched).toBe(0)
  await expect(page.locator('[data-test=status-cache]')).toHaveText(
    'Cache: IndexedDB',
  )
})

test('falls back to memory-only and says so when IndexedDB is unavailable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      value: undefined,
      configurable: true,
    })
  })
  await open(page)
  await expect(page.locator('[data-test=status-cache]')).toContainText(
    'memory only',
  )
})

test('a user without access to a target does not see it (Enterprise role check)', async ({
  page,
}) => {
  await open(page, '', 'denied=INST2')
  await expect(treeRow(page, 't|INST')).toHaveCount(1)
  await expect(treeRow(page, 't|INST2')).toHaveCount(0)
  await search(page).fill('TEMP1')
  await expect(page.locator('[data-test=result-0]')).toBeVisible()
  expect(
    (await page.locator('[data-test=results] .path').allInnerTexts()).some(
      (t) => t.startsWith('INST2 '),
    ),
  ).toBe(false)
})

test('hidden packets stay hidden unless the filter is on', async ({ page }) => {
  await open(page)
  await expandTree(page, ['t|INST', 'g|INST|tlm'])
  await expect(treeRow(page, 'p|tlm|INST|HIDDEN')).toHaveCount(0)
  await page.locator('[data-test=flag-hidden]').click()
  await expect(treeRow(page, 'p|tlm|INST|HIDDEN')).toHaveCount(1)
})

test('filters narrow search results', async ({ page }) => {
  await open(page)
  await page
    .locator('[data-test=kind-toggle] button', { hasText: 'Telemetry' })
    .click()
  await page.locator('[data-test=flag-hasLimits]').click()
  // empty query + filter lists everything matching
  await expect(page.locator('[data-test=result-0]')).toBeVisible()
  const kinds = await page.locator('[data-test=results] .kind').allInnerTexts()
  expect(kinds.every((k) => k === 'TLM')).toBe(true)
})

test('no write API is ever called', async ({ page }) => {
  await page.clock.install()
  await open(page, 'cmd/INST/CLEAR')
  await search(page).fill('COLLECT')
  await page.locator('[data-test=result-0]').click()
  await page.locator('[data-test=refresh]').click()
  await expect(page.locator('[data-test=status]')).toHaveAttribute(
    'data-load-ms',
    /\d+/,
  )
  await page.clock.fastForward('02:00')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(500)
  const methods = await page.evaluate(() => [
    ...new Set(window.__defexplorerMock.calls.map((c) => c.method)),
  ])
  expect(methods.length).toBeGreaterThan(0)
  for (const m of methods) expect(READ_METHODS).toContain(m)
})

test('links to names containing a dot survive a reload and a new tab', async ({
  page,
  context,
}) => {
  await open(page)
  await search(page).fill('INST2 PARAMS.PKT')
  await page.locator('[data-test=result-0]').click()
  await expect(page.locator('[data-test=packet-view]')).toContainText(
    'PARAMS.PKT',
  )
  const res = await page.reload()
  expect(res.status()).toBe(200)
  await expect(page.locator('[data-test=packet-view]')).toContainText(
    'PARAMS.PKT',
  )
  await page.locator('[data-test=copy-link-packet]').click()
  const link = await clipboard(page)
  const tab = await context.newPage()
  expect((await tab.goto(link)).status()).toBe(200)
  await expect(tab.locator('[data-test=packet-view]')).toContainText(
    'PARAMS.PKT',
  )
})

test('the status bar stays visible above the COSMOS footer', async ({
  page,
}) => {
  await open(page)
  for (const height of [900, 700]) {
    await page.setViewportSize({ width: 1600, height })
    await expect
      .poll(async () => {
        const bar = await page.locator('[data-test=status]').boundingBox()
        const foot = await page.locator('#footer').boundingBox()
        return foot.y - (bar.y + bar.height)
      })
      .toBeGreaterThanOrEqual(0)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      ),
    ).toBeLessThanOrEqual(0)
  }
})

test.describe('in a short window', () => {
  test.use({ viewport: { width: 1600, height: 620 } })

  const inView = async (page, key) => {
    const row = treeRow(page, key)
    if (!(await row.count())) return false
    const r = await row.boundingBox()
    const t = await page.locator('[data-test=tree]').boundingBox()
    return r.y >= t.y && r.y + r.height <= t.y + t.height
  }

  test('a link scrolls the tree to a packet far down the list', async ({
    page,
  }) => {
    const key = 'i|tlm|INST2|HEALTH_STATUS|TEMP4'
    await page.goto('tlm/INST2/HEALTH_STATUS/TEMP4')
    await loaded(page)
    await expect.poll(() => inView(page, key)).toBe(true)
    // and again when everything comes from the cache
    await page.reload()
    await loaded(page)
    await expect.poll(() => inView(page, key)).toBe(true)
    // selecting something else far away scrolls too
    await search(page).fill('INST ADCS Q2')
    await page.locator('[data-test=result-0]').click()
    await expect.poll(() => inView(page, 'i|tlm|INST|ADCS|Q2')).toBe(true)
  })

  test('the tree does not jump back after the user scrolls', async ({
    page,
  }) => {
    await page.clock.install()
    await page.goto('tlm/INST2/HEALTH_STATUS/TEMP4')
    await loaded(page)
    const scroller = page.locator('[data-test=tree] .v-virtual-scroll')
    await expect
      .poll(() => inView(page, 'i|tlm|INST2|HEALTH_STATUS|TEMP4'))
      .toBe(true)
    await scroller.hover()
    await page.mouse.wheel(0, -5000)
    await expect.poll(() => scroller.evaluate((e) => e.scrollTop)).toBe(0)
    // a definition update arrives
    await page.evaluate(() =>
      window.__defexplorerMock.bumpTarget('INST', () => {}),
    )
    await page.clock.fastForward('02:00')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(800)
    expect(await scroller.evaluate((e) => e.scrollTop)).toBe(0)
  })
})

test('tree icons sit beside names, not on top of them', async ({ page }) => {
  await open(page, 'tlm/INST/HEALTH_STATUS/TEMP1')
  const row = treeRow(page, 'i|tlm|INST|HEALTH_STATUS|TEMP1')
  const label = await row.getByText('TEMP1', { exact: true }).boundingBox()
  const icon = await row.locator('.mdi-gauge').boundingBox()
  expect(icon.x).toBeGreaterThanOrEqual(label.x + label.width)
})

test('logging out clears the cached definitions', async ({ page, context }) => {
  const cached = (p) =>
    p.evaluate(async () => {
      const dbs = await indexedDB.databases()
      if (!dbs.some((d) => d.name === 'openc3-defexplorer')) return 0
      return new Promise((resolve) => {
        const r = indexedDB.open('openc3-defexplorer')
        r.onsuccess = () => {
          const c = r.result.transaction('targets').objectStore('targets')
          c.count().onsuccess = (e) => {
            r.result.close()
            resolve(e.target.result)
          }
        }
      })
    })
  const fetched = () =>
    page.evaluate(
      () =>
        window.__defexplorerMock.calls.filter((c) =>
          /^get_all_(tlm|cmds)$/.test(c.method),
        ).length,
    )
  // A second page outside the tool, like another COSMOS tab. Routed for both
  // pages: otherwise the preview server answers /blank with the tool itself,
  // which would load (and cache) everything again after the logout below.
  const other = await context.newPage()
  await context.route('**/blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: 'other tab' }),
  )
  await other.goto('blank')
  await other.evaluate(() => (localStorage.openc3Token = 'ses_one'))
  await open(page)
  await page.reload()
  await loaded(page)
  expect(await fetched()).toBe(0)

  // logout in another tab
  await other.evaluate(() => delete localStorage.openc3Token)
  await expect.poll(() => cached(other)).toBe(0)

  // a different login never uses what an earlier one cached
  await other.evaluate(() => (localStorage.openc3Token = 'ses_two'))
  await page.reload()
  await loaded(page)
  expect(await fetched()).toBe(6)
  await other.evaluate(() => (localStorage.openc3Token = 'ses_three'))
  await page.reload()
  await loaded(page)
  expect(await fetched()).toBe(6)

  // logout in this tab: COSMOS calls OpenC3Auth.clearTokens(), then reloads into
  // its login page (blank stands in for it; the harness has no login)
  expect(await cached(other)).toBeGreaterThan(0)
  await page.evaluate(() => {
    window.OpenC3Auth.clearTokens()
    location.href = 'blank'
  })
  await page.waitForURL('**/blank')
  await page.close()
  await expect.poll(() => cached(other)).toBe(0)
})

test('a failed target shows why, with details to copy and a retry', async ({
  page,
}) => {
  await open(page, '', 'fail=INST2&bad=INST')
  const status = page.locator('[data-test=status-errors]')
  await expect(status).toContainText('2 targets failed to load')
  await status.click()
  const lost = page.locator('[data-test=problem-INST2]')
  await expect(lost).toContainText('connection was lost')
  await expect(lost).toContainText('get_all_tlm')
  const bad = page.locator('[data-test=problem-INST]')
  await expect(bad).toContainText('Where: tlm INST BROKEN')
  await page.screenshot({ path: 'test-results/problems.png' })
  await lost.locator('[data-test=problem-copy]').click()
  expect(await clipboard(page)).toContain('Target: INST2')
  await page.evaluate(() => window.__defexplorerMock.noReply.clear())
  await lost.locator('[data-test=problem-retry]').click()
  await expect(lost).toHaveCount(0)
  await page.locator('[data-test=problems-close]').click()
  await expect(status).toContainText('1 target failed to load')
  // The tree leads there too
  await treeRow(page, 't|INST').click()
  await expect(bad).toBeVisible()
})

test('layout view, export and definition problems', async ({ page }) => {
  await open(page, 'tlm/INST/HEALTH_STATUS')
  await page.locator('[data-test=view-layout]').click()
  const map = page.locator('[data-test=layout-map]')
  await expect(map).toBeVisible()
  // Clicking an item in the layout opens it
  await map.locator('.lm-cell[data-item="TEMP1"]').first().click()
  await expect(page.locator('[data-test=detail]')).toContainText(
    'INST HEALTH_STATUS TEMP1',
  )
  // The view choice is remembered
  await page.reload()
  await loaded(page)
  await expect(page.locator('[data-test=layout-map]')).toBeVisible()

  // Export: capture the file instead of downloading it
  const exported = await page.evaluate(async () => {
    const got = []
    const orig = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (this.download)
        got.push(
          fetch(this.href)
            .then((r) => r.text())
            .then((text) => ({ name: this.download, text })),
        )
      else orig.call(this)
    }
    document.querySelector('[data-test=export-packet]').click()
    await new Promise((r) => setTimeout(r, 300))
    document.querySelector('[data-test=export-packet-csv]').click()
    const result = await Promise.all(got)
    HTMLAnchorElement.prototype.click = orig
    return result
  })
  expect(exported[0].name).toBe('INST_HEALTH_STATUS.csv')
  expect(exported[0].text).toContain('Item,Bit offset,Byte,Bit size')
  expect(exported[0].text).toContain('INST,HEALTH_STATUS,Telemetry,TEMP1,')

  // Status bar problem count lists them, with the filter on
  const problems = page.locator('[data-test=status-problems]')
  if (await problems.count()) {
    await problems.click()
    await expect(page.locator('[data-test=results]')).toBeVisible()
  }
})
