// Hash routes, so the same build works from FastAPI, a file URL and inside the Android app.
import { useSyncExternalStore } from 'react'

export type Route = 'today' | 'log' | 'trends' | 'me' | 'review'
const ROUTES: Route[] = ['today', 'log', 'trends', 'me', 'review']

function read(): Route {
  const r = location.hash.replace(/^#\/?/, '') as Route
  return ROUTES.includes(r) ? r : 'today'
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, read)
}

export function go(route: Route) {
  if (read() !== route) location.hash = `/${route}`
}

// ---------------------------------------------------------------- selected date (shared by screens)

let selected: string | null = null
const listeners = new Set<() => void>()

export const dateStore = {
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  get: () => selected,
  set(d: string | null) {
    selected = d
    listeners.forEach((l) => l())
  },
}

export function useSelectedDate(today: string): [string, (d: string | null) => void] {
  const d = useSyncExternalStore(dateStore.subscribe, dateStore.get)
  return [d ?? today, dateStore.set]
}
