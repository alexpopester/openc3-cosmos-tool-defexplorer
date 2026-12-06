/* Standalone harness: a fake COSMOS shell (app bar + #openc3-menu) around the real tool. */
import { createApp, h } from 'vue'
import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'
import { mdi } from 'vuetify/iconsets/mdi'
import 'vuetify/styles'
import '@mdi/font/css/materialdesignicons.css'
import App from '../src/App.vue'
import router from '../src/router.js'

// Same palette as @openc3/vue-common/plugins/cosmosThemeDark.js
const cosmosDark = {
  dark: true,
  colors: {
    primary: '#005A8F',
    secondary: '#4DACFF',
    tertiary: '#BBC1C9',
    'openc3-green': '#56f000',
    'openc3-yellow': '#fce83a',
    'openc3-red': '#ff3838',
    'openc3-blue': '#2dccff',
    'openc3-purple': '#c800c8',
    'openc3-black': '#ffffff',
    'openc3-white': '#ffffff',
  },
}

// Like COSMOS Core's /js/auth.js (there it's a global `let`, here on window):
// logout() clears the token, then COSMOS reloads into its login page.
window.OpenC3Auth = window.OpenC3Auth || {
  clearTokens() {
    delete localStorage.openc3Token
  },
  logout() {
    this.clearTokens()
    location.reload()
  },
  user() {
    return { name: 'Anonymous' }
  },
}

const vuetify = createVuetify({
  components,
  directives,
  theme: { defaultTheme: 'cosmosDark', themes: { cosmosDark } },
  icons: { defaultSet: 'mdi', sets: { mdi } },
})

const Shell = {
  render() {
    return h('div', { class: 'harness' }, [
      h('header', { class: 'harness-bar' }, [
        h('span', { class: 'harness-logo' }, 'COSMOS'),
        h('div', { id: 'openc3-menu', class: 'harness-menu' }),
        h('span', { class: 'harness-badge' }, 'standalone · mock API'),
      ]),
      h('main', { class: 'v-main' }, [
        h('div', { class: 'v-container' }, [
          h('div', { id: 'openc3-tool' }, [h(App)]),
        ]),
      ]),
      h('footer', { id: 'footer', class: 'v-footer' }, 'COSMOS footer'),
    ])
  },
}

const style = document.createElement('style')
style.textContent = `
  .harness-bar { display:flex; align-items:center; gap:16px; height:48px; padding:0 16px;
    background:#1b2733; color:#fff; font-family:Roboto, sans-serif; border-bottom:1px solid #2c3e50; }
  .harness-logo { font-weight:700; letter-spacing:.08em; }
  .harness-menu { display:flex; align-items:center; gap:4px; flex:1; }
  .harness-title { font-size:18px; margin-right:12px; }
  .harness-badge { font-size:11px; opacity:.6; }
  /* Same frame as COSMOS 7.4: padded container, fixed footer over the page */
  .v-main { padding-bottom:33px; }
  .v-container { padding:16px !important; max-width:none !important; }
  #footer { position:fixed; left:0; right:0; bottom:0; height:33px; z-index:1000;
    background:#1b2733; color:#fff; }
  /* Unscoped rule that COSMOS's Script Runner leaks into every tool */
  .item { position:absolute; margin:5px; }
  #openc3-tool .v-application__wrap { min-height: 0 !important; }
`
document.head.appendChild(style)

createApp(Shell).use(router).use(vuetify).mount('#harness')
