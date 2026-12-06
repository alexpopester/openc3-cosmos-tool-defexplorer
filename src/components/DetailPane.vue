<template>
  <div class="detail" data-test="detail">
    <!-- 1. Header -->
    <section class="d-header">
      <div class="d-flex align-center">
        <span :class="['kind-chip', item.kind]">{{
          item.kind === 'cmd' ? 'PARAMETER' : 'ITEM'
        }}</span>
        <span v-if="item.derived" class="tag">DERIVED</span>
        <span v-if="item.isId" class="tag">ID</span>
        <span v-if="item.required" class="tag">REQUIRED</span>
        <span v-if="item.hidden" class="tag">HIDDEN</span>
        <span v-if="item.obfuscate" class="tag">OBFUSCATED</span>
      </div>
      <div class="d-name" data-test="detail-name">
        <span class="dim">{{ item.target }} {{ item.packet }}</span>
        {{ item.name }}
      </div>
      <div class="d-desc">{{ item.description || 'No description' }}</div>
      <div class="mt-2">
        <CopyButton
          :text="path"
          label="Path"
          icon="mdi-content-copy"
          data-test="copy-path"
          @copied="copied"
        />
        <template v-if="item.kind === 'tlm'">
          <CopyButton
            :text="tlm"
            label="tlm()"
            icon="mdi-console-line"
            data-test="copy-tlm"
            @copied="copied"
          />
          <CopyButton
            :text="waitCheck"
            label="wait_check()"
            icon="mdi-timer-sand"
            data-test="copy-wait-check"
            @copied="copied"
          />
        </template>
        <CmdCopy
          v-else-if="packet"
          :packet="packet"
          :ignored-parameters="ignoredParameters"
          @copied="copied"
        />
        <CopyButton
          :text="deepLink"
          label="Link"
          icon="mdi-link-variant"
          data-test="copy-link"
          @copied="copied"
        />
      </div>
    </section>

    <section v-if="problems.length" data-test="item-problems">
      <h4>Definition problems</h4>
      <div v-for="(p, n) in problems" :key="n" :class="['problem', p.severity]">
        <v-icon
          size="x-small"
          :icon="
            p.severity === 'info'
              ? 'mdi-information-outline'
              : 'mdi-alert-outline'
          "
          :color="
            p.severity === 'error'
              ? 'openc3-red'
              : p.severity === 'warning'
                ? 'openc3-yellow'
                : undefined
          "
        />
        {{ p.message }}
      </div>
    </section>

    <!-- 2. Layout -->
    <section>
      <h4>Layout</h4>
      <table class="kv">
        <tbody>
          <tr v-if="!item.derived">
            <th>Bit offset</th>
            <td>
              {{ item.bitOffset }}
              <span v-if="item.bitOffset < 0" class="note"
                >(from end of packet)</span
              >
              <span v-else class="note"
                >(byte {{ Math.floor(item.bitOffset / 8)
                }}<template v-if="item.bitOffset % 8"
                  >, bit {{ item.bitOffset % 8 }}</template
                >)</span
              >
            </td>
          </tr>
          <tr v-if="!item.derived">
            <th>Bit size</th>
            <td>
              {{ item.bitSize }}
              <span
                v-if="item.variableBitSize && item.arraySize === undefined"
                class="note"
                >(set by {{ item.variableBitSize.lengthItem }})</span
              >
              <span
                v-else-if="item.bitSize <= 0 && !item.variableBitSize"
                class="note"
                >(fills remainder of packet)</span
              >
            </td>
          </tr>
          <tr>
            <th>Data type</th>
            <td>{{ item.dataType }}</td>
          </tr>
          <tr v-if="item.arraySize !== undefined">
            <th>Array size</th>
            <td>
              {{ item.arraySize }} bits
              <span class="note">{{ arrayElements }}</span>
            </td>
          </tr>
          <tr v-if="item.endianness && !item.derived">
            <th>Byte order</th>
            <td>{{ endian }}</td>
          </tr>
          <tr v-if="item.overflow && !item.derived && isNumeric">
            <th>Overflow</th>
            <td>{{ item.overflow }}</td>
          </tr>
          <tr v-if="item.isId">
            <th>ID value</th>
            <td class="mono">{{ fmt(item.idValue) }}</td>
          </tr>
          <tr v-if="item.key">
            <th>Key</th>
            <td class="mono">{{ item.key }}</td>
          </tr>
          <tr v-if="item.variableBitSize">
            <th>Variable size</th>
            <td>
              <span class="mono">{{ variableSize }}</span>
              <span class="note">(read at run time)</span>
            </td>
          </tr>
          <tr v-if="item.parentItem">
            <th>Parent item</th>
            <td class="mono">{{ item.parentItem }}</td>
          </tr>
          <tr v-if="item.overlap">
            <th>Overlap</th>
            <td>Intentionally overlaps another item</td>
          </tr>
        </tbody>
      </table>
    </section>

    <!-- 3. Units and format -->
    <section v-if="item.units || item.formatString">
      <h4>Units and format</h4>
      <table class="kv">
        <tbody>
          <tr v-if="item.units">
            <th>Units</th>
            <td>
              {{ item.units }}
              <span v-if="item.unitsFull" class="note"
                >({{ item.unitsFull }})</span
              >
            </td>
          </tr>
          <tr v-if="item.formatString">
            <th>Format</th>
            <td class="mono">{{ item.formatString }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <!-- 4. Conversions -->
    <section v-if="conversions.length" data-test="conversions">
      <h4>Conversions</h4>
      <div v-for="c in conversions" :key="c.label" class="conv">
        <div class="conv-head">
          <b>{{ c.label }}</b> <span class="mono">{{ c.conv.shortName }}</span>
          <span v-if="c.conv.convertedType" class="note">
            → {{ c.conv.convertedType
            }}<template v-if="c.conv.convertedBitSize">
              {{ c.conv.convertedBitSize }}</template
            >
            <template v-if="c.conv.convertedArraySize">
              [{{ c.conv.convertedArraySize }} bits]</template
            >
          </span>
        </div>
        <div
          v-if="c.conv.type === 'polynomial'"
          class="equation"
          data-test="equation"
        >
          {{ poly(c.conv.coefficients) }}
        </div>
        <template v-else-if="c.conv.type === 'segmented'">
          <div
            v-for="s in segments(c.conv.segments)"
            :key="s.when"
            class="equation"
          >
            <span class="note">{{ s.when }}:</span> {{ s.equation }}
          </div>
        </template>
        <pre v-else-if="c.conv.type === 'generic'" class="code">{{
          c.conv.code.trim()
        }}</pre>
        <div v-else-if="c.conv.params.length" class="note mono">
          params: {{ c.conv.params.map(fmt).join(', ') }}
        </div>
        <div v-if="c.conv.type === 'other'" class="note small">
          Custom conversion: only the class name and parameters are available
          through the API.
        </div>
      </div>
    </section>

    <!-- 5. States -->
    <section v-if="item.states && item.states.length" data-test="states">
      <h4>States</h4>
      <table class="grid">
        <thead>
          <tr>
            <th>Name</th>
            <th>Value</th>
            <th>Color</th>
            <th>Hazardous</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in item.states" :key="s.name">
            <td class="mono">{{ s.name }}</td>
            <td class="mono">
              {{ fmt(s.value)
              }}<span v-if="s.value === 'ANY'" class="note">
                (any other value)</span
              >
            </td>
            <td>
              <span
                v-if="s.color"
                class="swatch"
                :style="{ background: swatch(s.color) }"
              />
              {{ s.color || '' }}
            </td>
            <td>
              <template v-if="s.hazardous">
                <v-icon size="x-small" icon="mdi-alert" color="openc3-yellow" />
                {{ s.hazardousDescription || 'Yes' }}
              </template>
              <span v-if="s.messagesDisabled" class="note"
                >messages disabled</span
              >
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <!-- 6. Limits -->
    <section v-if="item.limits" data-test="limits">
      <h4>
        Limits
        <span class="note">
          {{ item.limits.enabled ? 'enabled' : 'disabled' }}
          <template v-if="item.limits.persistence !== undefined">
            · persistence {{ item.limits.persistence }}</template
          >
          <template v-if="item.limits.response">
            · response {{ item.limits.response }}</template
          >
        </span>
      </h4>
      <div
        v-for="s in item.limits.sets"
        :key="s.name"
        class="limits-set"
        :data-test="'limits-' + s.name"
      >
        <div class="set-name">{{ s.name }}</div>
        <LimitsBand v-if="s.type === 'values'" :set="s" />
        <div v-else class="note">
          {{ changeText(s) }}
          <span v-if="s.changeColor">(goes {{ s.changeColor }})</span>
        </div>
      </div>
    </section>

    <!-- 7. Command parameters -->
    <section v-if="item.kind === 'cmd'" data-test="parameter">
      <h4>Parameter</h4>
      <table class="kv">
        <tbody>
          <tr v-if="item.minimum !== undefined">
            <th>Minimum</th>
            <td class="mono">{{ fmt(item.minimum) }}</td>
          </tr>
          <tr v-if="item.maximum !== undefined">
            <th>Maximum</th>
            <td class="mono">{{ fmt(item.maximum) }}</td>
          </tr>
          <tr>
            <th>Default</th>
            <td class="mono">
              {{
                item.default === undefined || item.default === null
                  ? '(none)'
                  : fmt(item.default)
              }}
            </td>
          </tr>
          <tr>
            <th>Required</th>
            <td>{{ item.required ? 'Yes' : 'No' }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="item.meta">
      <h4>Meta</h4>
      <table class="kv">
        <tbody>
          <tr v-for="(v, k) in item.meta" :key="k">
            <th>{{ k }}</th>
            <td class="mono">{{ [].concat(v).join(' ') }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<script>
import CopyButton from './CopyButton.vue'
import CmdCopy from './CmdCopy.vue'
import LimitsBand from './LimitsBand.vue'
import { itemPath } from '../services/defs.js'
import { itemIssues } from '../services/lint.js'
import {
  polynomialEquation,
  segmentedEquations,
  fmtValue,
  fmtEndianness,
  fmtVariableSize,
} from '../services/format.js'
import { tlmSnippet, waitCheckSnippet } from '../services/snippets.js'

const SWATCH = {
  GREEN: '#56f000',
  YELLOW: '#fce83a',
  RED: '#ff3838',
  BLUE: '#2dccff',
  PURPLE: '#c800c8',
  BLACK: '#000000',
  WHITE: '#ffffff',
}

export default {
  components: { CopyButton, CmdCopy, LimitsBand },
  props: {
    item: { type: Object, required: true },
    packet: { type: Object, default: null },
    ignoredParameters: { type: Array, default: () => [] },
    deepLink: { type: String, default: '' },
  },
  emits: ['copied'],
  computed: {
    /** Errors and warnings naming this item (services/lint.js); notes stay on the packet */
    problems() {
      if (!this.packet) return []
      return itemIssues(this.packet, this.item.name).filter(
        (i) => i.severity !== 'info',
      )
    },
    path() {
      return itemPath(this.item)
    },
    tlm() {
      return tlmSnippet(this.item)
    },
    waitCheck() {
      return waitCheckSnippet(this.item)
    },
    endian() {
      return fmtEndianness(this.item.endianness)
    },
    isNumeric() {
      return ['INT', 'UINT', 'FLOAT'].includes(this.item.dataType)
    },
    variableSize() {
      return fmtVariableSize(this.item.variableBitSize)
    },
    arrayElements() {
      const { arraySize, bitSize, variableBitSize } = this.item
      if (variableBitSize)
        return `(length set by ${variableBitSize.lengthItem})`
      if (arraySize <= 0) return '(fills remainder of packet)'
      if (bitSize > 0)
        return `(${arraySize / bitSize} × ${bitSize}-bit elements)`
      return ''
    },
    conversions() {
      const out = []
      if (this.item.readConversion)
        out.push({ label: 'Read', conv: this.item.readConversion })
      if (this.item.writeConversion)
        out.push({ label: 'Write', conv: this.item.writeConversion })
      return out
    },
  },
  methods: {
    fmt: fmtValue,
    poly: polynomialEquation,
    segments: segmentedEquations,
    swatch(c) {
      return SWATCH[c] || c.toLowerCase()
    },
    changeText(s) {
      switch (s.changeType) {
        case 'SEQUENCE':
          return `Must increase by exactly ${s.sequenceStep ?? 1} each sample`
        case 'CHANGE':
          return 'Must change every sample'
        case 'STATIC':
          return 'Must never change'
        default:
          return s.changeType
      }
    },
    copied(e) {
      this.$emit('copied', e)
    },
  },
}
</script>

<style scoped>
.detail {
  height: 100%;
  overflow-y: auto;
  padding: 10px 14px 24px;
  font-size: 13px;
}
section {
  margin-bottom: 14px;
}
.problem {
  font-size: 12px;
  padding: 2px 0;
}
h4 {
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.7;
  margin-bottom: 4px;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  padding-bottom: 2px;
}
h4 .note {
  text-transform: none;
  letter-spacing: 0;
  font-weight: 400;
}
.d-name {
  font-family: monospace;
  font-size: 16px;
  font-weight: 600;
  margin-top: 4px;
  word-break: break-all;
}
.dim {
  opacity: 0.6;
  font-weight: 400;
}
.d-desc {
  opacity: 0.85;
  white-space: pre-wrap;
  margin-top: 2px;
}
.kind-chip {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 3px;
}
.kind-chip.cmd {
  background: rgba(var(--v-theme-openc3-purple), 0.35);
}
.kind-chip.tlm {
  background: rgba(var(--v-theme-openc3-blue), 0.3);
}
.tag {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 3px;
  margin-left: 6px;
  border: 1px solid rgba(var(--v-border-color), 0.4);
}
.kv th {
  text-align: left;
  font-weight: 500;
  opacity: 0.65;
  padding: 1px 12px 1px 0;
  white-space: nowrap;
  vertical-align: top;
}
.kv td {
  padding: 1px 0;
}
.grid {
  border-collapse: collapse;
  width: 100%;
}
.grid th {
  text-align: left;
  font-weight: 500;
  opacity: 0.65;
  font-size: 12px;
  padding: 2px 8px 2px 0;
}
.grid td {
  padding: 2px 8px 2px 0;
  border-top: 1px solid rgba(var(--v-border-color), 0.08);
}
.swatch {
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 2px;
  vertical-align: middle;
  margin-right: 4px;
  border: 1px solid rgba(128, 128, 128, 0.5);
}
.mono {
  font-family: monospace;
}
.note {
  opacity: 0.6;
  font-size: 12px;
}
.small {
  font-size: 11px;
}
.conv {
  margin-bottom: 8px;
}
.equation {
  font-family: 'Cambria Math', 'STIX Two Math', serif;
  font-size: 15px;
  padding: 2px 0 0 8px;
}
.code {
  font-size: 12px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  padding: 6px 8px;
  border-radius: 4px;
  white-space: pre-wrap;
  margin-top: 4px;
}
.set-name {
  font-weight: 600;
  font-size: 12px;
}
.limits-set {
  margin-bottom: 4px;
}
</style>
