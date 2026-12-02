import { createRouter, createWebHistory } from 'vue-router'
import { prependBasePath } from '@openc3/js-common/utils'
import { NotFound } from '@openc3/vue-common/components'

// Deep links: /tools/defexplorer/tlm/INST/HEALTH_STATUS/TEMP1
const routes = [
  {
    path: '/:kind(cmd|tlm)?/:target?/:packet?/:item?',
    name: 'DefExplorer',
    component: () => import('./tools/defexplorer/DefExplorer.vue'),
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'NotFound',
    component: NotFound,
  },
]
routes.forEach((route) => prependBasePath(route))

export default createRouter({
  history: createWebHistory(),
  routes,
})
