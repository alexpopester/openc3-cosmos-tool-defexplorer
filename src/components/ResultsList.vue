<template>
  <div class="results" data-test="results">
    <div class="results-header">
      <span v-if="searching && !results.length">Searching…</span>
      <span v-else-if="!results.length">No matches{{ loadingNote }}</span>
      <span v-else>
        {{ total.toLocaleString() }} match{{ total === 1 ? '' : 'es' }}
        <template v-if="total > results.length"
          >(showing first {{ results.length }})</template
        >{{ loadingNote }}
      </span>
      <span class="hint">↑↓ to move · Enter to open · Esc to clear</span>
    </div>
    <v-virtual-scroll
      ref="scroller"
      :items="results"
      :item-height="ROW_HEIGHT"
      class="results-scroll"
      item-key="id"
    >
      <template #default="{ item: r, index }">
        <div
          :class="[
            'result',
            { active: index === activeIndex, selected: r.id === selectedId },
          ]"
          :data-test="'result-' + index"
          @click="$emit('select', r, index)"
          @mouseenter="$emit('hover', index)"
        >
          <div class="line1">
            <span :class="['kind', r.kind]">{{ r.kind.toUpperCase() }}</span>
            <!-- eslint-disable-next-line vue/no-v-html -- built from escapeHtml()/highlight(), which escape all text -->
            <span class="path" v-html="pathHtml(r)" />
            <v-icon
              v-if="r.flags.includes('hazardous')"
              size="x-small"
              icon="mdi-alert"
              color="openc3-yellow"
              class="ml-1"
            />
            <v-icon
              v-if="r.flags.includes('hasLimits')"
              size="x-small"
              icon="mdi-gauge"
              color="secondary"
              class="ml-1"
            />
            <span class="type"
              >{{ r.dataType
              }}<template v-if="r.units"> · {{ r.units }}</template></span
            >
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -- highlight() escapes all text -->
          <div class="line2" v-html="hl(r.desc) || '&nbsp;'" />
        </div>
      </template>
    </v-virtual-scroll>
  </div>
</template>

<script>
import { highlight, escapeHtml } from '../services/ui.js'

const ROW_HEIGHT = 46

export default {
  props: {
    results: { type: Array, default: () => [] },
    total: { type: Number, default: 0 },
    query: { type: String, default: '' },
    activeIndex: { type: Number, default: -1 },
    selectedId: { type: String, default: null },
    searching: { type: Boolean, default: false },
    stillLoading: { type: Boolean, default: false },
  },
  emits: ['select', 'hover'],
  data() {
    return { ROW_HEIGHT }
  },
  computed: {
    terms() {
      const q = this.query.split(/[\s\p{P}\p{S}]+/u).filter(Boolean)
      return q
    },
    loadingNote() {
      return this.stillLoading ? ' — still loading targets' : ''
    },
  },
  watch: {
    activeIndex(i) {
      const sc = this.$refs.scroller
      if (!sc || i < 0) return
      const el = sc.$el
      const top = i * ROW_HEIGHT
      if (top < el.scrollTop) el.scrollTop = top
      else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight)
        el.scrollTop = top + ROW_HEIGHT - el.clientHeight
    },
  },
  methods: {
    hl(text) {
      return highlight(text, this.terms)
    },
    pathHtml(r) {
      const dim = (t) => `<span class="dim">${escapeHtml(t)}</span>`
      if (r.docType === 'item')
        return `${dim(r.target)} ${dim(r.packet)} <span class="name">${this.hl(r.name)}</span>`
      return `${dim(r.target)} <span class="name">${this.hl(r.packet)}</span><span class="pkt-tag">packet</span>`
    },
  },
}
</script>

<style scoped>
.results {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.results-header {
  display: flex;
  justify-content: space-between;
  padding: 6px 12px;
  font-size: 12px;
  opacity: 0.8;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.hint {
  opacity: 0.6;
}
.results-scroll {
  flex: 1;
}
.result {
  height: 46px;
  padding: 4px 12px;
  cursor: pointer;
  border-bottom: 1px solid rgba(var(--v-border-color), 0.06);
  overflow: hidden;
}
.result.active {
  background: rgba(var(--v-theme-on-surface), 0.08);
}
.result.selected {
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-secondary));
}
.line1 {
  display: flex;
  align-items: center;
  font-family: monospace;
  font-size: 13px;
  white-space: nowrap;
}
.path {
  overflow: hidden;
  text-overflow: ellipsis;
}
.path :deep(.dim) {
  opacity: 0.65;
}
.path :deep(.name) {
  font-weight: 600;
}
.kind {
  font-size: 10px;
  font-weight: 700;
  padding: 0 4px;
  margin-right: 8px;
  border-radius: 3px;
  font-family: sans-serif;
}
.kind.cmd {
  background: rgba(var(--v-theme-openc3-purple), 0.35);
}
.kind.tlm {
  background: rgba(var(--v-theme-openc3-blue), 0.3);
}
.path :deep(.pkt-tag) {
  font-size: 10px;
  opacity: 0.6;
  margin-left: 6px;
  font-family: sans-serif;
}
.type {
  margin-left: auto;
  padding-left: 12px;
  font-size: 11px;
  opacity: 0.7;
}
.line2 {
  font-size: 12px;
  opacity: 0.75;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
:deep(mark) {
  background: rgba(var(--v-theme-openc3-yellow), 0.35);
  color: inherit;
  border-radius: 2px;
}
</style>
