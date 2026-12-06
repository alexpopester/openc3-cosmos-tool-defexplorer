<template>
  <div ref="root" class="defexp" :style="{ height: height + 'px' }">
    <top-bar :menus="menus" :title="title" />

    <!-- Top bar: search, kind toggle, filters, refresh -->
    <div class="toolbar">
      <v-text-field
        ref="search"
        v-model="query"
        class="search"
        density="compact"
        variant="outlined"
        hide-details
        clearable
        autocomplete="off"
        spellcheck="false"
        prepend-inner-icon="mdi-magnify"
        placeholder="Search targets, packets, items, descriptions, units, states  ( / )"
        data-test="search"
        @keydown="onSearchKey"
        @click:clear="query = ''"
      />
      <v-btn-toggle
        v-model="kindMode"
        mandatory
        density="compact"
        variant="outlined"
        divided
        class="ml-2"
        data-test="kind-toggle"
      >
        <v-btn value="cmd" size="small" class="text-none">Commands</v-btn>
        <v-btn value="tlm" size="small" class="text-none">Telemetry</v-btn>
        <v-btn value="both" size="small" class="text-none">Both</v-btn>
      </v-btn-toggle>
      <v-btn
        icon="mdi-refresh"
        size="small"
        variant="text"
        class="ml-1"
        title="Clear cache and reload all definitions"
        :loading="store && store.state.loading"
        data-test="refresh"
        @click="refresh"
      />
    </div>
    <div class="filters">
      <v-select
        v-model="filters.targets"
        :items="targetOptions"
        multiple
        chips
        closable-chips
        density="compact"
        variant="outlined"
        hide-details
        placeholder="All targets"
        class="target-filter"
        data-test="filter-targets"
      />
      <v-chip-group
        v-model="filters.flags"
        multiple
        column
        selected-class="text-secondary"
        class="flag-chips"
      >
        <v-chip
          v-for="f in flagOptions"
          :key="f.value"
          :value="f.value"
          size="small"
          filter
          variant="outlined"
          :data-test="'flag-' + f.value"
        >
          {{ f.title }}
        </v-chip>
      </v-chip-group>
      <v-chip
        size="small"
        variant="outlined"
        :class="['ml-1', { 'text-secondary': filters.showHidden }]"
        :prepend-icon="filters.showHidden ? 'mdi-check' : undefined"
        data-test="flag-hidden"
        @click="filters.showHidden = !filters.showHidden"
      >
        Hidden packets
      </v-chip>
      <v-select
        v-model="filters.dataTypes"
        :items="dataTypeOptions"
        multiple
        chips
        closable-chips
        density="compact"
        variant="outlined"
        hide-details
        placeholder="Any type"
        class="type-filter ml-2"
        data-test="filter-types"
      />
      <v-btn
        v-if="anyFilter"
        size="small"
        variant="text"
        class="text-none ml-1"
        @click="clearFilters"
        >Clear filters</v-btn
      >
    </div>

    <div class="panes">
      <!-- Left: tree -->
      <div class="pane left" :style="{ width: leftWidth + 'px' }">
        <DefTree
          v-if="store"
          :store="store"
          :version="version"
          :kind-mode="kindMode"
          :show-hidden="filters.showHidden"
          :selection="selection"
          @select="selectFromTree"
          @problem="showProblems = true"
        />
      </div>
      <div class="splitter" title="Drag to resize" @mousedown="startDrag" />

      <!-- Center: results or packet -->
      <div class="pane center">
        <ResultsList
          v-if="searchActive"
          :results="results"
          :total="total"
          :query="query || ''"
          :active-index="activeIndex"
          :selected-id="selectedId"
          :searching="searching"
          :still-loading="store && store.state.loading"
          @select="openResult"
          @hover="(i) => (activeIndex = i)"
        />
        <PacketView
          v-else-if="currentPacket"
          :packet="currentPacket"
          :selected-item="selection.item"
          :ignored-parameters="ignoredParameters"
          :deep-link="packetLink"
          @select-item="(name) => select({ ...selection, item: name })"
          @select-related="
            (r) =>
              select({ kind: 'tlm', target: r[0], packet: r[1], item: r[2] })
          "
          @copied="copied"
          @export-target="exportTarget"
        />
        <div v-else class="empty">
          <template v-if="store && store.state.fatal">
            <v-icon icon="mdi-alert-circle" color="openc3-red" size="large" />
            <div>{{ store.state.fatal }}</div>
          </template>
          <template
            v-else-if="
              store &&
              selection.packet &&
              store.state.status[selection.target] === 'error'
            "
          >
            <v-icon icon="mdi-alert-circle" color="openc3-red" size="large" />
            <div>
              {{ selection.target }} {{ selection.packet }} isn't available
              because {{ selection.target }} failed to load.
            </div>
            <v-btn
              size="small"
              variant="tonal"
              class="text-none"
              @click="showProblems = true"
              >Show why</v-btn
            >
          </template>
          <template v-else-if="selection.packet && !resolving">
            <v-icon icon="mdi-help-circle-outline" size="large" />
            <div>
              {{ selection.target }} {{ selection.packet }} was not found.
            </div>
          </template>
          <template v-else>
            <v-icon icon="mdi-book-search-outline" size="x-large" />
            <div>Search, or pick a packet in the tree.</div>
            <div class="hint">
              Paste a full path like <code>INST HEALTH_STATUS TEMP1</code> to
              jump straight to it.
            </div>
          </template>
        </div>
      </div>

      <!-- Right: detail -->
      <div class="pane right">
        <DetailPane
          v-if="currentItem"
          :item="currentItem"
          :packet="currentPacket"
          :ignored-parameters="ignoredParameters"
          :deep-link="itemLink"
          @copied="copied"
        />
        <div v-else class="empty">
          <template v-if="selection.item && !resolving"
            >{{ selection.item }} was not found in
            {{ selection.packet }}.</template
          >
          <template v-else
            >Select an item or parameter to see its full definition.</template
          >
        </div>
      </div>
    </div>

    <!-- Status bar -->
    <div
      class="statusbar"
      data-test="status"
      :data-first-target-ms="firstTargetMs"
      :data-load-ms="loadMs"
      :data-saving="store ? String(store.state.saving) : undefined"
      :data-search-ms="perf.search"
    >
      <template v-if="store">
        <span v-if="store.state.loading" data-test="status-loading">
          <v-progress-circular indeterminate size="10" width="2" class="mr-1" />
          Loading targets {{ loadedCount }}/{{ store.state.targetNames.length }}
        </span>
        <span v-else
          >{{ store.state.targetNames.length - deniedCount }} targets</span
        >
        <span>{{ store.state.packetCount.toLocaleString() }} packets</span>
        <span data-test="status-items"
          >{{ store.state.itemCount.toLocaleString() }} items</span
        >
        <span v-if="loadTime">loaded in {{ loadTime }}</span>
        <span
          :class="{ warn: store.state.cacheMode === 'memory' }"
          data-test="status-cache"
        >
          <template v-if="store.state.cacheMode === 'memory'">
            <v-icon size="x-small" icon="mdi-alert" /> Cache: memory only
            (IndexedDB unavailable, definitions reload every visit)
          </template>
          <template v-else-if="store.state.cacheMode"
            >Cache: IndexedDB</template
          >
        </span>
        <span v-if="searchMode === 'main-thread'" class="warn"
          >Search running on main thread (workers unavailable)</span
        >
        <button
          v-if="errorTargets.length"
          type="button"
          class="err"
          :title="errorTitle"
          data-test="status-errors"
          @click="showProblems = true"
        >
          <v-icon size="x-small" icon="mdi-alert-circle" />
          {{ errorTargets.length }} target{{
            errorTargets.length === 1 ? '' : 's'
          }}
          failed to load: show why
        </button>
        <button
          v-if="store.state.problemCount"
          type="button"
          class="problems"
          title="Definitions COSMOS accepted that will probably cause trouble. Click to list them."
          data-test="status-problems"
          @click="showDefinitionProblems"
        >
          <v-icon size="x-small" icon="mdi-alert-outline" />
          {{ store.state.problemCount.toLocaleString() }} definition problem{{
            store.state.problemCount === 1 ? '' : 's'
          }}
        </button>
        <span v-if="deniedCount" :title="deniedTitle"
          >{{ deniedCount }} not accessible</span
        >
      </template>
    </div>

    <LoadProblems
      v-if="store"
      v-model="showProblems"
      :problems="store.state.problems"
      :status="store.state.status"
      @retry="(name) => store.retry(name)"
      @copied="({ ok }) => copied({ text: 'error details', ok })"
    />

    <v-snackbar
      v-model="snack.show"
      :timeout="1800"
      location="bottom right"
      :color="snack.color"
    >
      <span class="snack-text">{{ snack.text }}</span>
    </v-snackbar>
  </div>
</template>

<script>
import { markRaw, reactive } from 'vue'
import { TopBar } from '@openc3/vue-common/components'
import DefTree from '../../components/DefTree.vue'
import ResultsList from '../../components/ResultsList.vue'
import PacketView from '../../components/PacketView.vue'
import LoadProblems from '../../components/LoadProblems.vue'
import DetailPane from '../../components/DetailPane.vue'
import {
  DefinitionApi,
  currentScope,
  currentUser,
  openc3Auth,
} from '../../services/api.js'
import { DefinitionStore } from '../../services/loader.js'
import { createSearchClient } from '../../services/searchClient.js'
import { itemId } from '../../services/defs.js'
import { cacheSession } from '../../services/session.js'
import { toCsv, toMarkdown, download, exportName } from '../../services/icd.js'
import { deleteCacheDatabase } from '../../services/cache.js'
import {
  debounce,
  copyText,
  linkSafePath,
  toolHeight,
} from '../../services/ui.js'

const LEFT_WIDTH_KEY = 'defexplorer.leftWidth'
const SEARCH_DEBOUNCE_MS = 80

export default {
  components: {
    TopBar,
    DefTree,
    ResultsList,
    PacketView,
    DetailPane,
    LoadProblems,
  },
  data() {
    return {
      title: 'Definition Explorer',
      store: null,
      showProblems: false,
      search: null,
      searchMode: null,
      height: 600,
      leftWidth: this.loadLeftWidth(),
      query: '',
      kindMode: 'both',
      filters: { targets: [], flags: [], dataTypes: [], showHidden: false },
      results: [],
      total: 0,
      searching: false,
      activeIndex: -1,
      resolving: false,
      perf: { search: '' }, // exposed as data-* for perf tests
      snack: { show: false, text: '', color: undefined },
      flagOptions: [
        { title: 'Has limits', value: 'hasLimits' },
        { title: 'Has states', value: 'hasStates' },
        { title: 'Has conversion', value: 'hasConversion' },
        { title: 'Derived', value: 'derived' },
        { title: 'Hazardous', value: 'hazardous' },
        { title: 'Has problems', value: 'hasProblems' },
      ],
      dataTypeOptions: ['INT', 'UINT', 'FLOAT', 'STRING', 'BLOCK'],
      menus: [
        {
          label: 'File',
          items: [
            {
              label: 'Refresh definitions',
              icon: 'mdi-refresh',
              command: () => this.refresh(),
            },
            {
              label: 'Copy link to this view',
              icon: 'mdi-link-variant',
              command: () => this.copyCurrentLink(),
            },
          ],
        },
      ],
    }
  },
  computed: {
    version() {
      return this.store ? this.store.state.version : 0
    },
    loadedCount() {
      this.version
      return this.store
        ? Object.values(this.store.state.status).filter(
            (s) => s === 'loaded' || s === 'cached',
          ).length
        : 0
    },
    deniedTargets() {
      if (!this.store) return []
      return Object.entries(this.store.state.status)
        .filter(([, s]) => s === 'denied')
        .map(([n]) => n)
    },
    deniedCount() {
      return this.deniedTargets.length
    },
    deniedTitle() {
      return 'Your role cannot read: ' + this.deniedTargets.join(', ')
    },
    errorTargets() {
      if (!this.store) return []
      return Object.entries(this.store.state.status)
        .filter(([, s]) => s === 'error')
        .map(([n]) => n)
    },
    errorTitle() {
      return this.errorTargets
        .map((n) => {
          const list = this.store.state.problems[n]?.list || []
          return `${n}: ${list.map((p) => p.reason).join(' ')}`
        })
        .join('\n')
    },
    loadTime() {
      const s = this.store && this.store.state
      if (!s || !s.doneAt || !s.startedAt) return ''
      return ((s.doneAt - s.startedAt) / 1000).toFixed(1) + ' s'
    },
    firstTargetMs() {
      const s = this.store && this.store.state
      return s && s.firstTargetAt ? String(s.firstTargetAt - s.startedAt) : ''
    },
    loadMs() {
      const s = this.store && this.store.state
      return s && s.doneAt ? String(s.doneAt - s.startedAt) : ''
    },
    targetOptions() {
      return this.store
        ? this.store.state.targetNames.filter(
            (n) => this.store.state.status[n] !== 'denied',
          )
        : []
    },
    anyFilter() {
      return (
        this.filters.targets.length ||
        this.filters.flags.length ||
        this.filters.dataTypes.length
      )
    },
    searchActive() {
      return !!(this.query && this.query.trim()) || !!this.anyFilter
    },
    searchFilters() {
      // plain arrays: reactive proxies can't be posted to the worker
      return {
        kinds: this.kindMode === 'both' ? ['cmd', 'tlm'] : [this.kindMode],
        targets: [...this.filters.targets],
        flags: [...this.filters.flags],
        dataTypes: [...this.filters.dataTypes],
        showHidden: !!this.filters.showHidden,
      }
    },
    selection() {
      const p = this.$route.params
      const one = (v) => (Array.isArray(v) ? v[0] : v) || undefined
      return {
        kind: one(p.kind) || 'tlm',
        target: one(p.target),
        packet: one(p.packet),
        item: one(p.item),
      }
    },
    selectedId() {
      const s = this.selection
      return s.packet ? itemId(s.kind, s.target, s.packet, s.item) : null
    },
    currentPacket() {
      this.version
      const s = this.selection
      if (!this.store || !s.target || !s.packet) return null
      return this.store.getPacket(s.kind, s.target, s.packet)
    },
    currentItem() {
      const s = this.selection
      if (!this.currentPacket || !s.item) return null
      return this.currentPacket.items.find((i) => i.name === s.item) || null
    },
    ignoredParameters() {
      this.version
      return this.store && this.selection.target
        ? this.store.ignoredParameters(this.selection.target)
        : []
    },
    itemLink() {
      return this.linkFor(this.selection)
    },
    packetLink() {
      const { kind, target, packet } = this.selection
      return this.linkFor({ kind, target, packet })
    },
  },
  watch: {
    query() {
      this.debouncedSearch()
    },
    searchFilters: {
      handler() {
        this.debouncedSearch()
      },
      deep: true,
    },
    version() {
      if (this.searchActive) this.debouncedRefreshSearch()
      this.resolveSelection()
    },
    selection: {
      handler() {
        this.resolveSelection()
      },
      deep: true,
    },
  },
  created() {
    this.debouncedSearch = debounce(() => this.runSearch(), SEARCH_DEBOUNCE_MS)
    this.debouncedRefreshSearch = debounce(() => this.runSearch(), 300)
    this.searchSeq = 0
    this.init()
  },
  mounted() {
    this.onResize = () => this.computeHeight()
    this.onKey = (e) => this.globalKey(e)
    this.onFocus = () => this.store && this.store.recheck()
    this.onVisible = () =>
      document.visibilityState === 'visible' && this.onFocus()
    window.addEventListener('resize', this.onResize)
    window.addEventListener('keydown', this.onKey)
    // Logging out removes the token, here (then reloads) or in another tab
    this.loggedIn = !!localStorage.openc3Token
    // Logged out (or session expired) in this tab: COSMOS calls
    // OpenC3Auth.clearTokens() and then reloads or goes to login. Wipe the cache
    // there, while the page is still alive; a delete started at pagehide can be
    // dropped with the page (seen in Chromium 158). pagehide stays as a fallback.
    const auth = openc3Auth()
    if (auth && typeof auth.clearTokens === 'function') {
      const original = auth.clearTokens
      const wrapped = function (...args) {
        deleteCacheDatabase()
        return original.apply(this, args)
      }
      auth.clearTokens = wrapped
      this.unwrapAuth = () => {
        if (auth.clearTokens === wrapped) auth.clearTokens = original
      }
    }
    this.onPageHide = () => {
      if (this.loggedIn && !localStorage.openc3Token) deleteCacheDatabase()
    }
    this.onStorage = (e) => {
      if (e.key === 'openc3Token' && !e.newValue && this.search)
        this.search.clearAll().catch(() => {})
    }
    window.addEventListener('pagehide', this.onPageHide)
    window.addEventListener('storage', this.onStorage)
    window.addEventListener('focus', this.onFocus)
    document.addEventListener('visibilitychange', this.onVisible)
    // The COSMOS frame (footer, banners) can settle after the tool mounts
    this.frameObserver = new ResizeObserver(() => this.computeHeight())
    this.frameObserver.observe(document.body)
    const footer = document.querySelector('#footer, footer.v-footer')
    if (footer) this.frameObserver.observe(footer)
    this.$nextTick(() => {
      this.computeHeight()
      this.focusSearch()
    })
  },
  beforeUnmount() {
    window.removeEventListener('resize', this.onResize)
    this.frameObserver.disconnect()
    window.removeEventListener('keydown', this.onKey)
    window.removeEventListener('pagehide', this.onPageHide)
    if (this.unwrapAuth) this.unwrapAuth()
    window.removeEventListener('storage', this.onStorage)
    window.removeEventListener('focus', this.onFocus)
    document.removeEventListener('visibilitychange', this.onVisible)
    this.debouncedSearch.cancel()
    this.debouncedRefreshSearch.cancel()
    if (this.search) this.search.terminate()
  },
  methods: {
    async init() {
      const search = await createSearchClient()
      this.search = markRaw(search)
      this.searchMode = search.mode
      const store = new DefinitionStore({
        api: new DefinitionApi(),
        search,
        scope: currentScope(),
        user: currentUser(),
        session: cacheSession(
          window.localStorage,
          window.localStorage.openc3Token,
        ),
        useIndexedDB: typeof indexedDB !== 'undefined' && !!window.indexedDB,
        reactive,
        markRaw,
      })
      this.store = markRaw(store)
      this.resolveSelection()
      await store.init()
    },
    computeHeight() {
      const el = this.$refs.root
      if (!el) return
      const footer = document.querySelector('#footer, footer.v-footer')
      const container = el.parentElement.closest('.v-container')
      this.height = toolHeight({
        top: el.getBoundingClientRect().top + window.scrollY,
        viewport: window.innerHeight,
        footerTop: footer ? footer.getBoundingClientRect().top : undefined,
        padding: container
          ? parseFloat(getComputedStyle(container).paddingBottom) || 0
          : 0,
      })
    },
    loadLeftWidth() {
      try {
        const w = Number(localStorage.getItem(LEFT_WIDTH_KEY))
        return w >= 180 && w <= 700 ? w : 300
      } catch {
        return 300
      }
    },
    startDrag(e) {
      const startX = e.clientX
      const startW = this.leftWidth
      const move = (ev) => {
        this.leftWidth = Math.min(
          700,
          Math.max(180, startW + ev.clientX - startX),
        )
      }
      const up = () => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
        try {
          localStorage.setItem(LEFT_WIDTH_KEY, String(this.leftWidth))
        } catch {
          /* ignore */
        }
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
      e.preventDefault()
    },
    focusSearch() {
      const c = this.$refs.search
      if (c && c.focus) c.focus()
    },
    globalKey(e) {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target
      const tag = (t && t.tagName) || ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable))
        return
      e.preventDefault()
      this.focusSearch()
    },
    onSearchKey(e) {
      if (!this.searchActive) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (this.results.length)
          this.activeIndex = Math.min(
            this.results.length - 1,
            this.activeIndex + 1,
          )
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (this.results.length)
          this.activeIndex = Math.max(0, this.activeIndex - 1)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        this.openActive()
      } else if (e.key === 'Escape') {
        this.query = ''
      }
    },
    async openActive() {
      // Enter pressed right after typing: flush the debounced search first
      if (this._lastQuery !== this.query) {
        this.debouncedSearch.cancel()
        await this.runSearch()
      }
      const r = this.results[this.activeIndex]
      if (r) this.openResult(r, this.activeIndex)
    },
    async runSearch() {
      if (!this.search) return
      const seq = ++this.searchSeq
      if (!this.searchActive) {
        this.results = []
        this.total = 0
        this.activeIndex = -1
        this.searching = false
        return
      }
      this.searching = true
      try {
        const t0 = performance.now()
        const res = await this.search.search(
          this.query || '',
          this.searchFilters,
          500,
        )
        if (seq !== this.searchSeq) return
        this.perf.search = (performance.now() - t0).toFixed(1)
        const sameQuery = this._lastQuery === this.query
        this.results = Object.freeze(res.results)
        this.total = res.total
        if (!sameQuery || this.activeIndex >= this.results.length)
          this.activeIndex = this.results.length ? 0 : -1
        this._lastQuery = this.query
      } catch (e) {
        if (seq === this.searchSeq)
          this.notify(`Search failed: ${e.message}`, 'error')
      } finally {
        if (seq === this.searchSeq) this.searching = false
      }
    },
    linkFor(sel) {
      if (!sel || !sel.target || !sel.packet) return window.location.href
      const href = linkSafePath(this.$router.resolve(this.routeFor(sel)).href)
      return window.location.origin + href
    },
    routeFor(sel) {
      const params = { kind: sel.kind, target: sel.target, packet: sel.packet }
      if (sel.item) params.item = sel.item
      return { name: 'DefExplorer', params }
    },
    select(sel) {
      const cur = this.selection
      if (
        cur.kind === sel.kind &&
        cur.target === sel.target &&
        cur.packet === sel.packet &&
        cur.item === sel.item
      )
        return
      this.$router.push(
        linkSafePath(this.$router.resolve(this.routeFor(sel)).path),
      )
    },
    selectFromTree(sel) {
      // The center pane shows the packet, so leave search mode
      this.query = ''
      this.select(sel)
    },
    openResult(r, index) {
      if (index !== undefined) this.activeIndex = index
      if (r.docType === 'packet') {
        this.query = ''
        this.select({ kind: r.kind, target: r.target, packet: r.packet })
      } else {
        this.select({
          kind: r.kind,
          target: r.target,
          packet: r.packet,
          item: r.name,
        })
      }
    },
    async resolveSelection() {
      const s = this.selection
      if (
        !this.store ||
        !s.target ||
        !s.packet ||
        this.store.getPacket(s.kind, s.target, s.packet)
      ) {
        this.resolving = false
        return
      }
      const st = this.store.state.status[s.target]
      // Deep link to a target that hasn't loaded yet: fetch just that packet
      this.resolving = true
      await this.store.ensurePacket(s.kind, s.target, s.packet)
      this.resolving = !!(
        this.store.state.loading &&
        st !== 'loaded' &&
        st !== 'cached' &&
        !this.store.getPacket(s.kind, s.target, s.packet)
      )
    },
    /** Every command or telemetry packet of the current target, as one ICD file. */
    exportTarget({ kind, format }) {
      const s = this.selection
      const t = s && this.store && this.store.getTarget(s.target)
      if (!t) {
        this.notify(
          `${s ? s.target : 'The target'} hasn't finished loading yet`,
        )
        return
      }
      const packets = t[kind].filter(
        (p) => this.filters.showHidden || !(p.hidden || p.disabled),
      )
      const name = exportName(
        [t.name, kind === 'cmd' ? 'commands' : 'telemetry'],
        format,
      )
      if (format === 'csv')
        download(name, toCsv(packets), 'text/csv;charset=utf-8')
      else download(name, toMarkdown(packets), 'text/markdown;charset=utf-8')
      this.notify(`Exported ${packets.length} packets to ${name}`)
    },
    showDefinitionProblems() {
      this.query = ''
      this.filters.flags = ['hasProblems']
    },
    clearFilters() {
      this.filters.targets = []
      this.filters.flags = []
      this.filters.dataTypes = []
    },
    async refresh() {
      if (!this.store || this.store.state.loading) return
      await this.store.refresh()
      this.notify('Definitions reloaded')
    },
    async copyCurrentLink() {
      const ok = await copyText(this.itemLink)
      this.copied({ text: this.itemLink, ok })
    },
    copied({ text, ok }) {
      this.notify(
        ok
          ? `Copied: ${text}`
          : 'Copy failed — your browser blocked clipboard access',
        ok ? undefined : 'error',
      )
    },
    notify(text, color) {
      this.snack = { show: true, text, color }
    },
  },
}
</script>

<style scoped>
.defexp {
  display: flex;
  flex-direction: column;
  min-height: 400px;
}
.toolbar {
  display: flex;
  align-items: center;
  padding: 6px 8px 2px;
}
.search {
  flex: 1;
  max-width: 760px;
}
.search :deep(input) {
  font-family: monospace;
}
.search :deep(input::placeholder) {
  font-family: Roboto, sans-serif;
}
.filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  padding: 2px 8px 6px;
  gap: 2px;
}
.target-filter {
  max-width: 260px;
  min-width: 160px;
}
.type-filter {
  max-width: 240px;
  min-width: 130px;
}
.flag-chips {
  margin-left: 8px;
}
.flag-chips :deep(.v-slide-group__content) {
  padding: 0;
}
.panes {
  flex: 1;
  display: flex;
  min-height: 0;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.pane {
  min-height: 0;
  overflow: hidden;
}
.pane.left {
  flex: none;
}
.splitter {
  width: 5px;
  cursor: col-resize;
  background: rgba(var(--v-border-color), 0.12);
  flex: none;
}
.splitter:hover {
  background: rgba(var(--v-theme-secondary), 0.5);
}
.pane.center {
  flex: 1.5;
  min-width: 320px;
  border-right: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.pane.right {
  flex: 1;
  min-width: 300px;
}
.empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  opacity: 0.7;
  padding: 24px;
  text-align: center;
}
.empty .hint {
  font-size: 12px;
  opacity: 0.8;
}
.statusbar {
  display: flex;
  gap: 16px;
  font-size: 11px;
  padding: 3px 10px;
  opacity: 0.85;
  white-space: nowrap;
  overflow: hidden;
}
.statusbar .warn {
  color: rgb(var(--v-theme-openc3-yellow));
}
.statusbar .err {
  flex: none;
  text-decoration: underline;
  cursor: pointer;
  color: rgb(var(--v-theme-openc3-red));
}
.statusbar .problems {
  flex: none;
  text-decoration: underline;
  cursor: pointer;
  color: rgb(var(--v-theme-openc3-yellow));
}
.snack-text {
  font-family: monospace;
  font-size: 12px;
  word-break: break-all;
}
</style>
