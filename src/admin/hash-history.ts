import { createHashRouter } from 'react-router'

function currentEntry() {
  const state = window.history.state as { idx?: number } | null
  return typeof state?.idx === 'number'
    ? { index: state.idx, state, url: window.location.href, length: window.history.length }
    : undefined
}

export function bookmarkRoute(hash: string) {
  const fragment = hash.slice(1)
  if (fragment.startsWith('//')) return undefined
  return fragment.startsWith('/') ? fragment : '/' + fragment
}

/** Bring native fragment entries into the router's history when navigate events are unavailable. */
export function createAdminHashRouter(routes: Parameters<typeof createHashRouter>[0]) {
  if ((window as Window & { navigation?: EventTarget }).navigation) return createHashRouter(routes)
  let entry: ReturnType<typeof currentEntry>
  let tail = 0

  function remember(pushed = false) {
    const next = currentEntry()
    if (!next) return
    entry = next
    tail = pushed ? next.index : Math.max(tail, next.index)
  }

  // Subscribe before React Router so its history sees the repaired entry.
  window.addEventListener('popstate', event => {
    if (currentEntry()) {
      remember()
      return
    }
    if (!entry || window.location.href.split('#')[0] !== entry.url.split('#')[0]) return
    const route = bookmarkRoute(window.location.hash)
    if (!route) return

    // A fragment push changes the history length unless it discards exactly one forward entry.
    // Replay it as a router replacement so a blocked POP never has a zero history delta.
    if (tail - entry.index !== 1 && window.history.length === entry.length) {
      event.stopImmediatePropagation()
      window.history.replaceState(entry.state, '', entry.url)
      queueMicrotask(() => { void router.navigate(route, { replace: true }) })
      return
    }

    // React Router needs an entry index before its POP handler can reverse a blocked navigation.
    window.history.replaceState({ ...window.history.state, idx: entry.index + 1, key: Math.random().toString(36).slice(2) }, '')
    remember(true)
  }, { capture: true })

  const router = createHashRouter(routes)
  remember()
  let lastLocation = router.state.location
  router.subscribe(state => {
    if (state.location === lastLocation) return
    lastLocation = state.location
    remember(state.historyAction === 'PUSH')
  })
  return router
}
