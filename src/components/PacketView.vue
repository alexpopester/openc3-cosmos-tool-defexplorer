<template>
  <div class="packet-view" data-test="packet-view">
    <div class="pv-header">
      <div class="d-flex align-center flex-wrap">
        <span :class="['kind-chip', packet.kind]">{{
          packet.kind === 'cmd' ? 'COMMAND' : 'TELEMETRY'
        }}</span>
        <span class="pv-title">{{ packet.target }} {{ packet.name }}</span>
        <v-chip
          v-if="packet.hazardous"
          size="x-small"
          color="openc3-yellow"
          variant="flat"
          class="ml-2"
          prepend-icon="mdi-alert"
        >
          Hazardous
        </v-chip>
        <v-chip v-if="packet.hidden" size="x-small" class="ml-2">Hidden</v-chip>
        <v-chip v-if="packet.disabled" size="x-small" class="ml-2"
          >Disabled</v-chip
        >
        <v-chip v-if="packet.restricted" size="x-small" class="ml-2"
          >Restricted</v-chip
        >
        <v-chip v-if="packet.virtual" size="x-small" class="ml-2"
          >Virtual</v-chip
        >
      </div>
      <div class="pv-desc">{{ packet.description }}</div>
      <div v-if="packet.hazardousDescription" class="pv-hazard">
        <v-icon size="small" icon="mdi-alert" color="openc3-yellow" />
        {{ packet.hazardousDescription }}
      </div>
      <div class="pv-meta">
        <span><b>Size</b> {{ sizeText }}</span>
        <span v-if="packet.endianness"
          ><b>Default byte order</b> {{ endianText }}</span
        >
        <span><b>Items</b> {{ packet.itemCount }}</span>
        <span v-if="packet.validator"
          ><b>Validator</b> {{ packet.validator }}</span
        >
        <span v-if="packet.accessor && packet.accessor !== 'BinaryAccessor'"
          ><b>Accessor</b> {{ packet.accessor }}</span
        >
        <span v-if="packet.screen"
          ><b>Screen</b> {{ [].concat(packet.screen).join(' ') }}</span
        >
      </div>
      <div
        v-if="packet.relatedItems && packet.relatedItems.length"
        class="pv-meta"
      >
        <span><b>Related telemetry</b></span>
        <a
          v-for="r in packet.relatedItems"
          :key="r.join(' ')"
          class="related"
          @click="$emit('select-related', r)"
          >{{ r.join(' ') }}</a
        >
      </div>
      <div class="mt-2">
        <CopyButton
          :text="path"
          label="Packet path"
          icon="mdi-content-copy"
          @copied="$emit('copied', $event)"
        />
        <CmdCopy
          v-if="packet.kind === 'cmd'"
          :packet="packet"
          :ignored-parameters="ignoredParameters"
          @copied="$emit('copied', $event)"
        />
        <CopyButton
          :text="deepLink"
          label="Link"
          icon="mdi-link-variant"
          data-test="copy-link-packet"
          @copied="$emit('copied', $event)"
        />
      </div>
    </div>
    <v-data-table-virtual
      ref="table"
      v-model:sort-by="sortBy"
      class="pv-table"
      :headers="headers"
      :items="rows"
      item-value="name"
      density="compact"
      fixed-header
      height="100%"
      hover
      :row-props="rowProps"
      @click:row="(e, { item }) => $emit('select-item', item.name)"
    >
      <template #item.name="{ item }">
        <span :class="{ derived: item.derived, mono: true }">{{
          item.name
        }}</span>
        <v-icon
          v-if="item.isId"
          size="x-small"
          icon="mdi-identifier"
          class="ml-1"
          title="ID item"
        />
      </template>
      <template #item.flags="{ item }">
        <v-icon
          v-if="item.limits"
          size="x-small"
          icon="mdi-gauge"
          color="secondary"
          title="Limits"
        />
        <v-icon
          v-if="item.states"
          size="x-small"
          icon="mdi-format-list-bulleted-type"
          title="States"
        />
        <v-icon
          v-if="item.readConversion || item.writeConversion"
          size="x-small"
          icon="mdi-function-variant"
          title="Conversion"
        />
        <v-icon
          v-if="item.overlap"
          size="x-small"
          icon="mdi-layers-triple"
          color="openc3-yellow"
          title="Overlap"
        />
      </template>
    </v-data-table-virtual>
  </div>
</template>

<script>
import CopyButton from './CopyButton.vue'
import CmdCopy from './CmdCopy.vue'
import { packetPath } from '../services/defs.js'
import {
  fmtPacketSize,
  fmtEndianness,
  fmtTypeSize,
  fmtOffset,
  firstLine,
} from '../services/format.js'

// Items arrive in COSMOS's own order (Packet#as_json: by bit offset, items
// placed from the end after the rest, derived items last), the same order as
// the tree and Packet Viewer. `order` keeps that position so the Offset column
// sorts by layout instead of comparing "-32", "—" and "144" as values.
const byLayout = (a, b) => a.order - b.order

export default {
  components: { CopyButton, CmdCopy },
  props: {
    packet: { type: Object, required: true },
    selectedItem: { type: String, default: null },
    ignoredParameters: { type: Array, default: () => [] },
    deepLink: { type: String, default: '' },
  },
  emits: ['select-item', 'select-related', 'copied'],
  data() {
    return { sortBy: [] }
  },
  computed: {
    path() {
      return packetPath(this.packet)
    },
    sizeText() {
      return fmtPacketSize(this.packet.size)
    },
    endianText() {
      return fmtEndianness(this.packet.endianness)
    },
    headers() {
      const h = [
        { title: 'Name', key: 'name', width: '190px' },
        {
          title: 'Offset',
          key: 'offset',
          align: 'end',
          width: '64px',
          sortRaw: byLayout,
        },
        { title: 'Type', key: 'type', width: '120px' },
        { title: 'Units', key: 'units', width: '60px' },
      ]
      if (this.packet.kind === 'cmd')
        h.push({ title: 'Default', key: 'defaultText', width: '90px' })
      h.push(
        { title: 'Description', key: 'desc' },
        { title: '', key: 'flags', width: '76px', sortable: false },
      )
      return h
    },
    rows() {
      return this.packet.items.map((it, order) => ({
        ...it,
        order,
        offset: fmtOffset(it),
        type: fmtTypeSize(it),
        units: it.units || '',
        desc: firstLine(it.description),
        defaultText: this.defaultText(it),
      }))
    },
  },
  watch: {
    selectedItem() {
      this.scrollToSelected()
    },
    packet(now, before) {
      // A column sort from the last packet would hide that this one is in tree order
      if (
        !before ||
        now.kind !== before.kind ||
        now.target !== before.target ||
        now.name !== before.name
      )
        this.sortBy = []
      this.scrollToSelected()
    },
  },
  mounted() {
    this.scrollToSelected()
  },
  methods: {
    scrollToSelected() {
      this.$nextTick(() => {
        const t = this.$refs.table
        if (!t || !this.selectedItem) return
        const idx = this.rows.findIndex((r) => r.name === this.selectedItem)
        if (idx < 0) return
        if (typeof t.scrollToIndex === 'function')
          t.scrollToIndex(Math.max(0, idx - 3))
      })
    },
    rowProps({ item }) {
      return {
        class: item.name === this.selectedItem ? 'row-selected' : '',
        'data-test': 'item-row-' + item.name,
      }
    },
    defaultText(it) {
      const d = it.default
      if (d === undefined || d === null) return it.required ? 'REQUIRED' : ''
      if (typeof d === 'object') return d.binary || JSON.stringify(d)
      const st = (it.states || []).find((s) => String(s.value) === String(d))
      return st ? st.name : String(d)
    },
  },
}
</script>

<style scoped>
.packet-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.pv-header {
  padding: 10px 14px 6px;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.pv-title {
  font-family: monospace;
  font-size: 16px;
  font-weight: 600;
}
.kind-chip {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 3px;
  margin-right: 8px;
}
.kind-chip.cmd {
  background: rgba(var(--v-theme-openc3-purple), 0.35);
}
.kind-chip.tlm {
  background: rgba(var(--v-theme-openc3-blue), 0.3);
}
.pv-desc {
  margin-top: 4px;
  opacity: 0.85;
  white-space: pre-wrap;
}
.pv-hazard {
  margin-top: 4px;
  font-size: 13px;
}
.pv-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: 12px;
  margin-top: 6px;
  opacity: 0.9;
}
.pv-meta b {
  opacity: 0.6;
  font-weight: 500;
  margin-right: 4px;
}
.related {
  font-family: monospace;
  cursor: pointer;
  color: rgb(var(--v-theme-secondary));
}
.pv-table {
  flex: 1;
  min-height: 0;
  font-size: 12px;
}
.pv-table :deep(table) {
  table-layout: fixed;
}
.pv-table :deep(td) {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pv-table :deep(tr) {
  cursor: pointer;
}
.pv-table :deep(tr.row-selected) {
  background: rgba(var(--v-theme-secondary), 0.2);
}
.mono {
  font-family: monospace;
}
.derived {
  font-style: italic;
}
</style>
