/*
 * Bit layout of a packet for the layout map (components/LayoutMap.vue).
 *
 * COSMOS numbers bits from the most significant bit of byte 0, so bit offset 0
 * is the top-left cell. Rows are BITS_PER_ROW wide. Items that share bits get
 * separate lanes, and keep their lane on every row they cross. Rows covered by
 * one item and nothing else (a big block or array) collapse into one row.
 */

export const BITS_PER_ROW = 32

/** Size in bits if known statically, else null. */
function fixedSize(i) {
  if (i.variableBitSize) return null
  const size = i.arraySize ?? i.bitSize
  return size > 0 ? size : null
}

/**
 * Split items into: fixed (start and size known), open (start known, runs to a
 * variable end: bit size 0 or negative, or VARIABLE_BIT_SIZE), tail (placed
 * from the end of the packet), derived.
 */
export function classify(items) {
  const fixed = []
  const open = []
  const tail = []
  const derived = []
  for (const i of items) {
    if (i.derived) derived.push(i)
    else if (i.parentItem) continue
    else if (i.bitOffset < 0) tail.push(i)
    else if (fixedSize(i) === null) open.push(i)
    else fixed.push(i)
  }
  return { fixed, open, tail, derived }
}

/** Give each [start, end) segment a lane so overlapping segments never share one. */
export function assignLanes(segments) {
  const sorted = [...segments].sort(
    (a, b) => a.start - b.start || b.end - a.end,
  )
  const laneEnds = []
  for (const s of sorted) {
    let lane = laneEnds.findIndex((end) => end <= s.start)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = s.end
    s.lane = lane
  }
  return laneEnds.length
}

/**
 * Rows for one region of the packet.
 * @param segments [{ name, start, end, lane, ...meta }] in bits from the region start
 * @param totalBits region size; segments past it are clipped
 */
export function buildRows(segments, totalBits, bitsPerRow = BITS_PER_ROW) {
  const rowCount = Math.ceil(totalBits / bitsPerRow)
  const rows = []
  const byStart = [...segments].sort((a, b) => a.start - b.start)
  let next = 0 // index into byStart of the first segment not yet started
  let active = []
  for (let r = 0; r < rowCount; r++) {
    const rowStart = r * bitsPerRow
    const rowEnd = Math.min(rowStart + bitsPerRow, totalBits)
    while (next < byStart.length && byStart[next].start < rowEnd)
      active.push(byStart[next++])
    active = active.filter((s) => s.end > rowStart)
    const cells = active
      .filter((s) => s.start < rowEnd)
      .map((s) => ({
        seg: s,
        from: Math.max(s.start, rowStart) - rowStart,
        to: Math.min(s.end, rowEnd) - rowStart,
        first: s.start >= rowStart,
        last: s.end <= rowEnd,
      }))
    // Unused bits in lane 0's view: anything no segment covers
    const covered = new Array(rowEnd - rowStart).fill(false)
    for (const c of cells) covered.fill(true, c.from, c.to)
    const gaps = []
    for (let b = 0; b < covered.length; b++) {
      if (covered[b]) continue
      const from = b
      while (b < covered.length && !covered[b]) b++
      gaps.push({ from, to: b })
    }
    const lanes = cells.reduce((n, c) => Math.max(n, c.seg.lane + 1), 1)
    rows.push({
      row: r,
      startBit: rowStart,
      width: rowEnd - rowStart,
      cells,
      gaps,
      lanes,
    })
  }
  return collapse(rows)
}

/** Merge runs of 3+ rows that are entirely one segment into one "continues" row. */
function collapse(rows) {
  const out = []
  const whole = (row) =>
    row.cells.length === 1 &&
    !row.gaps.length &&
    !row.cells[0].first &&
    !row.cells[0].last &&
    row.cells[0].from === 0 &&
    row.cells[0].to === row.width
  for (let i = 0; i < rows.length; i++) {
    let j = i
    while (
      j + 1 < rows.length &&
      whole(rows[i]) &&
      whole(rows[j + 1]) &&
      rows[j + 1].cells[0].seg === rows[i].cells[0].seg
    )
      j++
    if (j - i >= 2) {
      out.push({
        ...rows[i],
        collapsed: {
          rows: j - i + 1,
          endBit: rows[j].startBit + rows[j].width,
        },
      })
      i = j
    } else out.push(rows[i])
  }
  return out
}

/**
 * Everything the layout map draws for one packet.
 * Returns { head: { rows, totalBits, openFrom }, tail: { rows, totalBits } | null, derived }
 */
export function packetLayout(packet, bitsPerRow = BITS_PER_ROW) {
  const { fixed, open, tail, derived } = classify(packet.items || [])
  const segs = fixed.map((i) => ({
    name: i.name,
    item: i,
    start: i.bitOffset,
    end: i.bitOffset + fixedSize(i),
  }))
  // Open-ended items: drawn one row past the fixed part, marked as variable
  let fixedEnd = segs.reduce((m, s) => Math.max(m, s.end), 0)
  for (const i of open) fixedEnd = Math.max(fixedEnd, i.bitOffset)
  const openEnd =
    Math.ceil((fixedEnd + (open.length ? bitsPerRow : 0)) / bitsPerRow) *
    bitsPerRow
  for (const i of open)
    segs.push({
      name: i.name,
      item: i,
      start: i.bitOffset,
      end: Math.max(openEnd, i.bitOffset + 1),
      variable: true,
    })
  assignLanes(segs)
  const totalBits = Math.max(
    open.length ? openEnd : fixedEnd,
    segs.reduce((m, s) => Math.max(m, s.end), 0),
  )
  let tailLayout = null
  if (tail.length) {
    // Offsets from the end: the region ends at bit 0 (= packet end)
    const depth = Math.max(...tail.map((i) => -i.bitOffset))
    const tsegs = tail.map((i) => {
      const size = fixedSize(i) ?? -i.bitOffset
      return {
        name: i.name,
        item: i,
        start: depth + i.bitOffset,
        end: Math.min(depth, depth + i.bitOffset + size),
      }
    })
    assignLanes(tsegs)
    const tBits = Math.ceil(depth / 8) * 8
    tailLayout = {
      rows: buildRows(tsegs, tBits, bitsPerRow),
      totalBits: tBits,
      depth,
    }
  }
  return {
    head: {
      rows: buildRows(segs, Math.max(totalBits, 8), bitsPerRow),
      totalBits,
      variable: open.length > 0,
    },
    tail: tailLayout,
    derived,
  }
}
