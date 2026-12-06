<template>
  <div
    class="def-tree"
    data-test="tree"
    @wheel.passive="pinned = false"
    @mousedown="pinned = false"
    @touchstart.passive="pinned = false"
  >
    <v-virtual-scroll
      ref="scroller"
      :items="rows"
      :item-height="ROW_HEIGHT"
      height="100%"
      item-key="key"
    >
      <template #default="{ item: row }">
        <div
          :class="[
            'tree-row',
            {
              selected: row.key === selectedKey,
              'is-hidden': row.hiddenPacket,
            },
          ]"
          :style="{ paddingLeft: 4 + row.depth * 14 + 'px' }"
          :data-key="row.key"
          :title="row.title"
          @click="onClick(row)"
        >
          <v-icon
            v-if="row.expandable"
            size="small"
            class="twisty"
            :icon="
              expanded.has(row.key) ? 'mdi-chevron-down' : 'mdi-chevron-right'
            "
            @click.stop="toggle(row)"
          />
          <span v-else class="twisty-spacer" />
          <v-progress-circular
            v-if="row.loading"
            indeterminate
            size="12"
            width="2"
            class="mr-1"
          />
          <v-icon
            v-if="row.icon"
            size="x-small"
            :icon="row.icon"
            :color="row.iconColor"
            class="mr-1"
          />
          <span :class="['tree-label', row.type]">{{ row.label }}</span>
          <v-icon
            v-if="row.hazardous"
            size="x-small"
            icon="mdi-alert"
            color="openc3-yellow"
            class="ml-1"
            title="Hazardous"
          />
          <v-icon
            v-if="row.limits"
            size="x-small"
            icon="mdi-gauge"
            color="secondary"
            class="ml-1"
            title="Has limits"
          />
          <v-icon
            v-if="row.problem"
            size="x-small"
            icon="mdi-alert-outline"
            :color="severityColor(row.problem)"
            class="ml-1"
            :title="row.problemTitle"
            data-test="tree-problem"
          />
          <v-icon
            v-if="row.error"
            size="x-small"
            icon="mdi-alert-circle"
            color="openc3-red"
            class="ml-1"
            title="Failed to load. Click to see why."
            @click.stop="$emit('problem', row.target)"
          />
          <span v-if="row.count !== undefined" class="count">{{
            row.count
          }}</span>
        </div>
      </template>
    </v-virtual-scroll>
  </div>
</template>

<script>
import { itemId } from '../services/defs.js'
import { worstSeverity, severityColor } from '../services/lint.js'

/** Errors and warnings only: info (gaps, missing descriptions) stays out of the tree */
const serious = (issues) => (issues || []).filter((i) => i.severity !== 'info')
const problemTitle = (issues) =>
  issues.length ? issues.map((i) => i.message).join('\n') : undefined

const ROW_HEIGHT = 26
const KIND_LABEL = { cmd: 'Commands', tlm: 'Telemetry' }

export default {
  props: {
    store: { type: Object, required: true },
    version: { type: Number, default: 0 },
    kindMode: { type: String, default: 'both' }, // both | cmd | tlm
    showHidden: { type: Boolean, default: false },
    selection: { type: Object, default: null },
  },
  emits: ['select', 'problem'],
  data() {
    // pinned: keep the selection in view until the user scrolls or clicks
    return { ROW_HEIGHT, expanded: new Set(), pinned: false }
  },
  computed: {
    kinds() {
      return this.kindMode === 'both' ? ['cmd', 'tlm'] : [this.kindMode]
    },
    selectedKey() {
      const s = this.selection
      if (!s || !s.target) return null
      if (s.item) return 'i|' + itemId(s.kind, s.target, s.packet, s.item)
      if (s.packet) return 'p|' + itemId(s.kind, s.target, s.packet)
      return 't|' + s.target
    },
    rows() {
      this.version // recompute when definitions change
      const st = this.store.state
      const rows = []
      for (const name of st.targetNames) {
        const status = st.status[name]
        if (status === 'denied') continue
        const t = this.store.getTarget(name)
        const tKey = 't|' + name
        const packetsByKind = {}
        let packetCount = 0
        for (const k of this.kinds) {
          packetsByKind[k] = t
            ? t[k].filter((p) => this.showHidden || !(p.hidden || p.disabled))
            : []
          packetCount += packetsByKind[k].length
        }
        rows.push({
          key: tKey,
          type: 'target',
          depth: 0,
          label: name,
          target: name,
          expandable: !!t && packetCount > 0,
          loading: status === 'loading' || status === 'pending',
          error: status === 'error',
          title:
            status === 'error'
              ? (st.problems[name]?.list || []).map((p) => p.reason).join('\n')
              : `${packetCount} packets`,
          count: t ? packetCount : undefined,
          icon: 'mdi-target',
        })
        if (!t || !this.expanded.has(tKey)) continue
        for (const k of this.kinds) {
          let depth = 1
          const gKey = `g|${name}|${k}`
          if (this.kinds.length > 1) {
            rows.push({
              key: gKey,
              type: 'group',
              depth: 1,
              label: KIND_LABEL[k],
              target: name,
              kind: k,
              expandable: packetsByKind[k].length > 0,
              count: packetsByKind[k].length,
              icon: k === 'cmd' ? 'mdi-send' : 'mdi-format-list-bulleted',
            })
            if (!this.expanded.has(gKey)) continue
            depth = 2
          }
          for (const p of packetsByKind[k]) {
            const pKey = 'p|' + itemId(k, name, p.name)
            const pIssues = serious(p.issues)
            rows.push({
              key: pKey,
              type: 'packet',
              depth,
              label: p.name,
              kind: k,
              target: name,
              packet: p.name,
              expandable: p.items.length > 0,
              count: p.itemCount,
              hazardous: k === 'cmd' && (p.hazardous || p.hasHazardousStates),
              hiddenPacket: p.hidden || p.disabled,
              title: p.description,
              problem: worstSeverity(pIssues),
              problemTitle: problemTitle(pIssues),
            })
            if (!this.expanded.has(pKey)) continue
            for (const it of p.items) {
              const iIssues = pIssues.filter(
                (i) => i.items && i.items.includes(it.name),
              )
              rows.push({
                key: 'i|' + itemId(k, name, p.name, it.name),
                // prefixed: COSMOS has global rules for .item
                type: it.derived ? 'tree-item derived' : 'tree-item',
                depth: depth + 1,
                label: it.name,
                kind: k,
                target: name,
                packet: p.name,
                item: it.name,
                limits: !!it.limits,
                hazardous: !!(it.states && it.states.some((s) => s.hazardous)),
                title: it.description,
                problem: worstSeverity(iIssues),
                problemTitle: problemTitle(iIssues),
              })
            }
          }
        }
      }
      return rows
    },
  },
  watch: {
    selection: {
      handler() {
        this._revealed = false
        this.revealSelection()
      },
      deep: true,
    },
    rows() {
      // targets loading above the selection move it
      if (this.pinned) this.scrollToSelection()
    },
    version() {
      // a deep-linked target may only now have loaded
      if (this.selection && this.selection.target && !this._revealed)
        this.revealSelection()
    },
  },
  mounted() {
    this.revealSelection()
  },
  beforeUnmount() {
    cancelAnimationFrame(this._scrollFrame)
  },
  methods: {
    severityColor,
    toggle(row) {
      const s = new Set(this.expanded)
      if (s.has(row.key)) s.delete(row.key)
      else s.add(row.key)
      this.expanded = s
    },
    onClick(row) {
      if (row.type === 'target' || row.type === 'group') {
        if (row.expandable) this.toggle(row)
        else if (row.error) this.$emit('problem', row.target)
        return
      }
      if (row.type === 'packet' && !this.expanded.has(row.key)) this.toggle(row)
      this.$emit('select', {
        kind: row.kind,
        target: row.target,
        packet: row.packet,
        item: row.item,
      })
    },
    revealSelection() {
      const s = this.selection
      if (!s || !s.target || !this.store.getTarget(s.target)) return
      const keys = ['t|' + s.target]
      if (s.packet) {
        if (this.kinds.length > 1) keys.push(`g|${s.target}|${s.kind}`)
        if (s.item) keys.push('p|' + itemId(s.kind, s.target, s.packet))
      }
      const e = new Set(this.expanded)
      keys.forEach((k) => e.add(k))
      this.expanded = e
      this._revealed = true
      this.pinned = true
      this.scrollToSelection()
    },
    /**
     * The list only grows to its new height a few frames after rows change, so
     * keep trying until the selected row is in view.
     */
    scrollToSelection(tries = 30) {
      cancelAnimationFrame(this._scrollFrame)
      this._scrollFrame = requestAnimationFrame(() => {
        const idx = this.rows.findIndex((r) => r.key === this.selectedKey)
        const el = this.$refs.scroller?.$el
        if (idx < 0 || !el || !this.pinned) return
        const top = idx * ROW_HEIGHT
        const inView = () =>
          top >= el.scrollTop &&
          top + ROW_HEIGHT <= el.scrollTop + el.clientHeight
        if (inView()) return
        el.scrollTop = Math.max(0, idx - 3) * ROW_HEIGHT
        if (!inView() && tries > 0) this.scrollToSelection(tries - 1)
      })
    },
  },
}
</script>

<style scoped>
.def-tree {
  height: 100%;
  font-size: 13px;
  user-select: none;
}
.tree-row {
  display: flex;
  align-items: center;
  height: 26px;
  white-space: nowrap;
  cursor: pointer;
  padding-right: 8px;
}
.tree-row:hover {
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.tree-row.selected {
  background: rgba(var(--v-theme-secondary), 0.22);
}
.tree-row.is-hidden .tree-label {
  opacity: 0.55;
  font-style: italic;
}
.twisty,
.twisty-spacer {
  width: 18px;
  min-width: 18px;
}
.tree-label {
  overflow: hidden;
  text-overflow: ellipsis;
}
.tree-label.target {
  font-weight: 600;
}
.tree-label.group {
  opacity: 0.8;
}
.tree-label.derived {
  font-style: italic;
}
.count {
  margin-left: auto;
  padding-left: 8px;
  font-size: 11px;
  opacity: 0.6;
}
</style>
