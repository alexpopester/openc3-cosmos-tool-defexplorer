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
