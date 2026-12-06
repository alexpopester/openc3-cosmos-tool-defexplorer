/* eslint-disable vue/one-component-per-file -- small stand-ins for several COSMOS components */
/* Minimal stand-ins for @openc3/vue-common/components used by the tool. */
import { defineComponent, h, Teleport } from 'vue'
import { VBtn, VMenu, VList, VListItem } from 'vuetify/components'

export const TopBar = defineComponent({
  name: 'TopBar',
  props: {
    menus: { type: Array, default: () => [] },
    title: { type: String, default: '' },
  },
  mounted() {
    document.title = this.title
  },
  render() {
    return h(Teleport, { to: '#openc3-menu' }, [
      h('span', { class: 'harness-title' }, this.title),
      ...this.menus.map((menu) =>
        h(
          VMenu,
          {},
          {
            activator: ({ props }) =>
              h(
                VBtn,
                {
                  ...props,
                  variant: 'text',
                  size: 'small',
                  class: 'text-none',
                },
                () => menu.label,
              ),
            default: () =>
              h(VList, { density: 'compact' }, () =>
                menu.items.map((it) =>
                  h(VListItem, {
                    title: it.label,
                    prependIcon: it.icon,
                    onClick: it.command,
                  }),
                ),
              ),
          },
        ),
      ),
    ])
  },
})

export const NotFound = defineComponent({
  name: 'NotFound',
  render: () => h('div', { style: 'padding:24px' }, 'Not found'),
})
