// Stress target: 500 packets, 100,000 items (generated in-browser by the mock API with ?stress=1).
import { test, expect } from '@playwright/test'

test.setTimeout(120_000)

test('stress target: tree < 2 s, index < 5 s, search < 100 ms, no long UI freezes', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__longTasks = []
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          window.__longTasks.push({ start: e.startTime, duration: e.duration })
      }).observe({ type: 'longtask', buffered: true })
    } catch {
      /* not supported */
    }
  })
  await page.goto('?stress=1')
  const status = page.locator('[data-test=status]')
  await expect(status).toHaveAttribute('data-first-target-ms', /\d+/, {
    timeout: 30_000,
  })
  await expect(status).toHaveAttribute('data-load-ms', /\d+/, {
    timeout: 60_000,
  })
  const firstTarget = Number(await status.getAttribute('data-first-target-ms'))
  const load = Number(await status.getAttribute('data-load-ms'))
  await expect(page.locator('[data-test=status-items]')).toContainText('100,')

  // Median of 3 samples per query (single samples are noisy: GC in the worker)
  const searchTimes = {}
  const input = page.locator('[data-test=search] input')
  for (const q of [
    'VOLT',
    'PWR_TEMP1',
    'pressure sensor',
    'NOMINAL',
    'THERM_PKT_052',
    'COMM_RATE',
    'presure',
  ]) {
    const samples = []
    for (let i = 0; i < 3; i++) {
      await input.fill('')
      await page.waitForTimeout(150)
      await input.fill(q)
      await page.waitForTimeout(400)
      samples.push(Number(await status.getAttribute('data-search-ms')))
    }
    samples.sort((a, b) => a - b)
    searchTimes[q] = samples[1]
  }
  // Long tasks, minus time the mock API itself spent generating / (de)serializing
  // responses (in COSMOS that work is the network + axios JSON parse).
  const { longTasks, mockBusy } = await page.evaluate(() => ({
    longTasks: window.__longTasks,
    mockBusy: window.__mockBusy || [],
  }))
  const toolTime = (t) => {
    let d = t.duration
    for (const [s, e] of mockBusy)
      d -= Math.max(0, Math.min(e, t.start + t.duration) - Math.max(s, t.start))
    return d
  }
  const maxLongTask = Math.max(0, ...longTasks.map(toolTime))
  const maxRaw = Math.max(0, ...longTasks.map((t) => t.duration))

  const report = {
    firstTargetMs: firstTarget,
    totalLoadMs: load,
    searchMs: searchTimes,
    maxLongTaskMs: Math.round(maxLongTask),
    maxLongTaskIncludingMockMs: Math.round(maxRaw),
    longTasksOver200: longTasks.filter((t) => toolTime(t) > 200).length,
  }
  console.log('PERF', JSON.stringify(report))
  test
    .info()
    .annotations.push({ type: 'perf', description: JSON.stringify(report) })

  expect(firstTarget).toBeLessThan(2000)
  expect(load).toBeLessThan(5000)
  for (const [q, ms] of Object.entries(searchTimes))
    expect(ms, `search "${q}"`).toBeLessThan(100)
  expect(
    maxLongTask,
    'longest UI freeze attributable to the tool',
  ).toBeLessThan(200)
})

test('stress target from the IndexedDB cache: fast reopen without long UI freezes', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.goto('?stress=1')
  const status = page.locator('[data-test=status]')
  await expect(status).toHaveAttribute('data-load-ms', /\d+/, {
    timeout: 60_000,
  })
  await expect(status).toHaveAttribute('data-saving', 'false', {
    timeout: 30_000,
  })
  await page.addInitScript(() => {
    window.__longTasks = []
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        window.__longTasks.push({ start: e.startTime, duration: e.duration })
    }).observe({ type: 'longtask', buffered: true })
  })
  await page.reload()
  await expect(status).toHaveAttribute('data-load-ms', /\d+/, {
    timeout: 60_000,
  })
  const load = Number(await status.getAttribute('data-load-ms'))
  const { longTasks, mockBusy, fetched } = await page.evaluate(() => ({
    longTasks: window.__longTasks,
    mockBusy: window.__mockBusy || [],
    fetched: window.__defexplorerMock.calls.filter((c) =>
      c.method.startsWith('get_all_'),
    ).length,
  }))
  const toolTime = (t) => {
    let d = t.duration
    for (const [s, e] of mockBusy)
      d -= Math.max(0, Math.min(e, t.start + t.duration) - Math.max(s, t.start))
    return d
  }
  const maxLongTask = Math.max(0, ...longTasks.map(toolTime))
  console.log(
    'PERF cached',
    JSON.stringify({
      reopenMs: load,
      maxLongTaskMs: Math.round(maxLongTask),
      fetched,
    }),
  )
  expect(fetched).toBe(0)
  expect(maxLongTask).toBeLessThan(200)
  await expect(page.locator('[data-test=status-items]')).toContainText('100,')
})
