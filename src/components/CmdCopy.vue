<template>
  <span class="cmd-copy">
    <CopyButton
      :text="snippet"
      label="cmd()"
      icon="mdi-console-line"
      data-test="copy-cmd"
      @copied="$emit('copied', $event)"
    />
    <v-menu v-if="hazardous" location="bottom">
      <template #activator="{ props }">
        <v-btn
          v-bind="props"
          size="small"
          variant="tonal"
          density="comfortable"
          class="mr-1 mb-1"
          icon="mdi-dots-vertical"
          title="More copy options"
          data-test="copy-cmd-more"
        />
      </template>
      <v-list density="compact">
        <v-list-item
          prepend-icon="mdi-alert"
          base-color="openc3-yellow"
          data-test="copy-cmd-no-hazardous"
          @click="copyNoHazardous"
        >
          <v-list-item-title
            >Copy as cmd_no_hazardous_check(…)</v-list-item-title
          >
          <v-list-item-subtitle
            >Skips the hazardous confirmation prompt</v-list-item-subtitle
          >
        </v-list-item>
      </v-list>
    </v-menu>
  </span>
</template>

<script>
import CopyButton from './CopyButton.vue'
import { cmdSnippet, isHazardousCommand } from '../services/snippets.js'
import { copyText } from '../services/ui.js'

export default {
  components: { CopyButton },
  props: {
    packet: { type: Object, required: true },
    ignoredParameters: { type: Array, default: () => [] },
  },
  emits: ['copied'],
  computed: {
    snippet() {
      return cmdSnippet(this.packet, {
        ignoredParameters: this.ignoredParameters,
      })
    },
    hazardous() {
      return isHazardousCommand(this.packet)
    },
  },
  methods: {
    async copyNoHazardous() {
      const text = cmdSnippet(this.packet, {
        ignoredParameters: this.ignoredParameters,
        noHazardousCheck: true,
      })
      const ok = await copyText(text)
      this.$emit('copied', { text, ok })
    },
  },
}
</script>
