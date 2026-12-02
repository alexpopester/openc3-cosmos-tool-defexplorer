<template>
  <v-btn
    size="small"
    variant="tonal"
    density="comfortable"
    class="copy-btn mr-1 mb-1 text-none"
    :prepend-icon="icon"
    :title="text"
    :data-test="dataTest"
    @click="copy"
  >
    {{ label }}
  </v-btn>
</template>

<script>
import { copyText } from '../services/ui.js'

export default {
  props: {
    text: { type: String, required: true },
    label: { type: String, required: true },
    icon: { type: String, default: 'mdi-content-copy' },
    dataTest: { type: String, default: undefined },
  },
  emits: ['copied'],
  methods: {
    async copy() {
      const ok = await copyText(this.text)
      this.$emit('copied', { text: this.text, ok })
    },
  },
}
</script>
