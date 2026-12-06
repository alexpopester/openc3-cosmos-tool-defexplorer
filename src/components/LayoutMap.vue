<template>
  <div class="layout-map" data-test="layout-map">
    <div class="lm-head">
      <span class="lm-label" />
      <div class="lm-bits">
        <span
          v-for="b in bitsPerRow"
          :key="b"
          :class="['lm-bitno', { byte: (b - 1) % 8 === 0 }]"
          >{{ b - 1 }}</span
        >
      </div>
    </div>
    <v-virtual-scroll
      ref="scroller"
      class="lm-scroll"
      :items="rows"
      :item-height="34"
      height="100%"
    >
      <template #default="{ item: row }">
        <div
          v-if="row.section"
          class="lm-section"
          :data-test="'lm-' + row.section"
        >
          {{ row.title }}
        </div>
        <div v-else-if="row.derived" class="lm-derived">
          <a
            v-for="d in row.derived"
            :key="d.name"
            :class="['lm-chip', { selected: d.name === selectedItem }]"
            :title="d.description"
            @click="$emit('select-item', d.name)"
            >{{ d.name }}</a
          >
        </div>
        <div
          v-else
          class="lm-row"
          :style="{ height: rowHeight(row) + 'px' }"
          :data-row="row.key"
        >
          <span class="lm-label">{{ row.label }}</span>
          <div class="lm-bits">
            <span
              v-for="g in row.gaps"
              :key="'g' + g.from"
              class="lm-gap"
              :style="span(g.from, g.to, 0)"
              title="Unused bits"
            />
            <a
              v-for="c in row.cells"
              :key="c.seg.name"
              :class="cellClass(c)"
              :style="span(c.from, c.to, c.seg.lane)"
              :title="cellTitle(c)"
              :data-item="c.seg.name"
              @click="$emit('select-item', c.seg.name)"
              ><span class="lm-name">{{
                row.collapsed
                  ? `${c.seg.name} continues (${row.collapsed.rows} rows)`
                  : c.seg.name
              }}</span></a
            >
          </div>
        </div>
      </template>
    </v-virtual-scroll>
  </div>
</template>

<script>
import { packetLayout, BITS_PER_ROW } from '../services/layout.js'
import { itemIssues, worstSeverity } from '../services/lint.js'
import { fmtTypeSize } from '../services/format.js'

const LANE_H = 24

export default {
  props: {
    packet: { type: Object, required: true },
    selectedItem: { type: String, default: null },
  },
  emits: ['select-item'],
  data() {
    return { bitsPerRow: BITS_PER_ROW }
  },
  computed: {
    layout() {
      return packetLayout(this.packet, this.bitsPerRow)
    },
    problems() {
      const out = {}
      for (const i of this.packet.items) {
        const s = worstSeverity(
          itemIssues(this.packet, i.name).filter((x) => x.severity !== 'info'),
        )
        if (s) out[i.name] = s
      }
      return out
    },
    rows() {
      const { head, tail, derived } = this.layout
      const rows = head.rows.map((r) => ({
        ...r,
        key: 'h' + r.row,
        label: this.byteLabel(r),
      }))
      if (tail) {
        rows.push({
          key: 'tail',
          section: 'tail',
          title: 'Placed from the end of the packet',
        })
        for (const r of tail.rows)
          rows.push({
            ...r,
            key: 't' + r.row,
            label: `end−${(tail.totalBits - r.startBit) / 8}`,
          })
      }
      if (derived.length) {
        rows.push({
          key: 'derived-title',
          section: 'derived',
          title: 'Derived (computed, not in the packet bytes)',
        })
        rows.push({ key: 'derived', derived })
      }
      return rows
    },
  },
  watch: {
    selectedItem() {
      this.scrollToSelected()
    },
  },
  mounted() {
    this.scrollToSelected()
  },
  methods: {
    byteLabel(r) {
      const b = r.startBit / 8
      return r.collapsed ? `${b}–${r.collapsed.endBit / 8 - 1}` : String(b)
    },
    rowHeight(row) {
      return row.lanes * LANE_H + 6
    },
    span(from, to, lane) {
      return {
        left: (from / this.bitsPerRow) * 100 + '%',
        width: ((to - from) / this.bitsPerRow) * 100 + '%',
        top: 3 + lane * LANE_H + 'px',
        height: LANE_H - 2 + 'px',
      }
    },
    cellClass(c) {
      const it = c.seg.item
      return [
        'lm-cell',
        {
          selected: c.seg.name === this.selectedItem,
          id: it.isId,
          variable: c.seg.variable,
          'cont-left': !c.first,
          'cont-right': !c.last,
          error: this.problems[c.seg.name] === 'error',
          warning: this.problems[c.seg.name] === 'warning',
        },
      ]
    },
    cellTitle(c) {
      const it = c.seg.item
      const size = it.arraySize ?? it.bitSize
      const lines = [
        `${it.name}: ${fmtTypeSize(it)}`,
        c.seg.variable
          ? `starts at bit ${it.bitOffset}, size set at run time`
          : it.bitOffset < 0
            ? `bit offset ${it.bitOffset} from the end, ${size} bits`
            : `bits ${it.bitOffset}–${it.bitOffset + size - 1} (byte ${Math.floor(it.bitOffset / 8)})`,
      ]
      if (it.description) lines.push(it.description)
      for (const x of itemIssues(this.packet, it.name))
        if (x.severity !== 'info') lines.push('⚠ ' + x.message)
      return lines.join('\n')
    },
    scrollToSelected() {
      this.$nextTick(() => {
        const name = this.selectedItem
        if (!name || !this.$refs.scroller) return
        const idx = this.rows.findIndex(
          (r) =>
            (r.cells && r.cells.some((c) => c.seg.name === name)) ||
            (r.derived && r.derived.some((d) => d.name === name)),
        )
        if (idx >= 0) this.$refs.scroller.scrollToIndex(Math.max(0, idx - 2))
      })
    },
  },
}
</script>

<style scoped>
.layout-map {
  display: flex;
  flex-direction: column;
  height: 100%;
  font-size: 11px;
}
.lm-head {
  display: flex;
  padding: 4px 8px 2px;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.lm-scroll {
  flex: 1;
  min-height: 0;
  padding: 0 8px;
}
.lm-label {
  width: 56px;
  min-width: 56px;
  text-align: right;
  padding-right: 8px;
  font-family: monospace;
  opacity: 0.6;
  align-self: center;
}
.lm-bits {
  position: relative;
  flex: 1;
  display: flex;
}
.lm-bitno {
  flex: 1;
  text-align: center;
  font-family: monospace;
  opacity: 0.45;
  font-size: 9px;
}
.lm-bitno.byte {
  opacity: 0.8;
  border-left: 1px solid rgba(var(--v-border-color), 0.4);
}
.lm-row {
  display: flex;
  border-bottom: 1px solid rgba(var(--v-border-color), 0.12);
}
.lm-cell,
.lm-gap {
  position: absolute;
  box-sizing: border-box;
}
.lm-gap {
  background: repeating-linear-gradient(
    45deg,
    transparent 0 4px,
    rgba(var(--v-theme-on-surface), 0.08) 4px 8px
  );
}
.lm-cell {
  display: flex;
  align-items: center;
  overflow: hidden;
  padding: 0 4px;
  border: 1px solid rgba(var(--v-theme-secondary), 0.55);
  background: rgba(var(--v-theme-secondary), 0.14);
  border-radius: 3px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.lm-cell:hover {
  background: rgba(var(--v-theme-secondary), 0.28);
}
.lm-cell.id {
  background: rgba(var(--v-theme-openc3-purple), 0.25);
  border-color: rgba(var(--v-theme-openc3-purple), 0.7);
}
.lm-cell.variable {
  border-right-style: dashed;
}
.lm-cell.cont-left {
  border-left-style: dotted;
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
}
.lm-cell.cont-right {
  border-right-style: dotted;
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}
.lm-cell.warning {
  border-color: rgb(var(--v-theme-openc3-yellow));
}
.lm-cell.error {
  border-color: rgb(var(--v-theme-openc3-red));
}
.lm-cell.selected {
  background: rgba(var(--v-theme-secondary), 0.5);
  border-width: 2px;
}
.lm-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: monospace;
}
.lm-section {
  padding: 10px 0 4px 64px;
  font-weight: 600;
  opacity: 0.8;
}
.lm-derived {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px 0 10px 64px;
}
.lm-chip {
  font-family: monospace;
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px dashed rgba(var(--v-theme-on-surface), 0.4);
  cursor: pointer;
  font-style: italic;
}
.lm-chip.selected {
  background: rgba(var(--v-theme-secondary), 0.4);
}
</style>
