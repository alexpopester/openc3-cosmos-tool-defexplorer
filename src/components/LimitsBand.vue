<template>
  <div class="band" :title="title">
    <div class="seg red" />
    <div class="seg yellow">
      <span class="edge">{{ f(set.redLow) }}</span>
    </div>
    <div class="seg green">
      <span class="edge">{{ f(set.yellowLow) }}</span>
      <div v-if="hasGreenBand" class="blue">
        <span>{{ f(set.greenLow) }} … {{ f(set.greenHigh) }}</span>
      </div>
      <span class="edge right">{{ f(set.yellowHigh) }}</span>
    </div>
    <div class="seg yellow">
      <span class="edge right">{{ f(set.redHigh) }}</span>
    </div>
    <div class="seg red" />
  </div>
</template>

<script>
import { fmtNum } from '../services/format.js'

/* Equal-width bands (not to scale) so every threshold stays readable. */
export default {
  props: { set: { type: Object, required: true } },
  computed: {
    hasGreenBand() {
      return this.set.greenLow !== undefined && this.set.greenHigh !== undefined
    },
    title() {
      const s = this.set
      let t = `Red < ${fmtNum(s.redLow)} ≤ Yellow < ${fmtNum(s.yellowLow)} ≤ Green ≤ ${fmtNum(s.yellowHigh)} < Yellow ≤ ${fmtNum(s.redHigh)} < Red`
      if (this.hasGreenBand)
        t += ` · operational band ${fmtNum(s.greenLow)} to ${fmtNum(s.greenHigh)}`
      return t
    },
  },
  methods: {
    f(v) {
      return v === undefined ? '' : fmtNum(v)
    },
  },
}
</script>

<style scoped>
.band {
  display: flex;
  height: 20px;
  margin: 2px 0 22px;
  border-radius: 3px;
  overflow: visible;
  font-size: 10px;
}
.seg {
  position: relative;
  flex: 1;
}
.seg.green {
  flex: 2.2;
  display: flex;
  align-items: center;
  justify-content: center;
}
.red {
  background: rgb(var(--v-theme-openc3-red));
}
.yellow {
  background: rgb(var(--v-theme-openc3-yellow));
}
.green {
  background: rgb(var(--v-theme-openc3-green));
}
.blue {
  background: rgb(var(--v-theme-openc3-blue));
  color: #000;
  padding: 0 4px;
  height: 70%;
  display: flex;
  align-items: center;
  border-radius: 2px;
  font-weight: 600;
}
.edge {
  position: absolute;
  left: 0;
  top: 21px;
  transform: translateX(-50%);
  white-space: nowrap;
  opacity: 0.85;
}
.edge.right {
  left: auto;
  right: 0;
  transform: translateX(50%);
}
</style>
