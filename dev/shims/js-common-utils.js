/* global __BASE_URL__ */
export function prependBasePath(route) {
  if (route.name !== 'NotFound')
    route.path = `${__BASE_URL__}/${route.path.replace(/^\//, '')}`
  route.children?.forEach(prependBasePath)
}
