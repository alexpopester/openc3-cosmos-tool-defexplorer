<template>
  <v-dialog
    :model-value="modelValue"
    max-width="760"
    scrollable
    @update:model-value="(v) => $emit('update:modelValue', v)"
  >
    <v-card data-test="problems">
      <v-card-title>Targets that failed to load</v-card-title>
      <v-card-text>
        <div v-if="!names.length">Everything has loaded now.</div>
        <div
          v-for="name in names"
          :key="name"
          class="problem-target"
          :data-test="'problem-' + name"
        >
          <div class="problem-head">
            <strong>{{ name }}</strong>
            <v-spacer />
            <CopyButton
              :text="report(name)"
              label="Copy details"
              data-test="problem-copy"
              @copied="(c) => $emit('copied', c)"
            />
            <v-btn
              size="small"
              variant="tonal"
              density="comfortable"
              class="mb-1 text-none"
              prepend-icon="mdi-refresh"
              :loading="busy(name)"
              data-test="problem-retry"
              @click="$emit('retry', name)"
              >Try again</v-btn
            >
          </div>
          <div class="problem-loaded">{{ problems[name].loaded }}</div>
          <div
            v-for="(p, i) in problems[name].list"
            :key="i"
            class="problem-step"
          >
            <div class="problem-reason">{{ p.reason }}</div>
            <div>
              Failed while: {{ p.stepLabel
              }}<template v-if="p.request"> ({{ p.request }})</template>, after
              {{ seconds(p.ms) }}
            </div>
            <div v-if="p.where">Where: {{ p.where }}</div>
            <pre class="problem-error">{{ p.error }}</pre>
          </div>
        </div>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn
          class="text-none"
          data-test="problems-close"
          @click="$emit('update:modelValue', false)"
          >Close</v-btn
        >
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import CopyButton from './CopyButton.vue'
import { problemReport, seconds } from '../services/problems.js'

export default {
  components: { CopyButton },
  props: {
    modelValue: { type: Boolean, default: false },
    problems: { type: Object, required: true }, // target -> { when, loaded, list }
    status: { type: Object, required: true },
  },
  emits: ['update:modelValue', 'retry', 'copied'],
  computed: {
    names() {
      return Object.keys(this.problems).sort()
    },
  },
  methods: {
    seconds,
    report(name) {
      return problemReport(name, this.problems[name])
    },
    busy(name) {
      return this.status[name] === 'loading'
    },
  },
}
</script>

<style scoped>
.problem-target + .problem-target {
  margin-top: 20px;
}
.problem-head {
  display: flex;
  align-items: center;
}
.problem-loaded {
  font-size: 13px;
  opacity: 0.8;
}
.problem-step {
  margin-top: 8px;
  padding-left: 10px;
  border-left: 3px solid rgb(var(--v-theme-openc3-red));
  font-size: 13px;
}
.problem-reason {
  font-size: 14px;
  margin-bottom: 4px;
}
.problem-error {
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
  font-size: 12px;
  margin-top: 4px;
}
</style>
