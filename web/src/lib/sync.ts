// Keeps the local store in line with the PC (protocol: app/sync.py).
// One round: upload new photos → push dirty rows → pull everything newer than lastRev → align AI settings.
// Rounds run on start, on focus / network back, every minute while visible, and shortly after a local edit.

import { getAiSettings, markAiSettingsSent, setAiSettings, type AiValues } from './ai'
import { api, ApiError, hasServer } from './api'
import { db, kvGet, kvSet, setLocalChangeListener, type TableName } from './db'
import type { PhotoRow, SyncKind, SyncMeta } from './types'

const KIND_TABLE: Record<SyncKind, TableName> = {
  diet: 'diet',
  workout: 'workout',
  body: 'body',
  meal_photo: 'photos',
  profile: 'settings',
  goals: 'settings',
}

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'unpaired' | 'error'

export interface SyncState {
  phase: SyncPhase
  lastSyncAt: number | null
  message: string | null
  queuedPhotos: number
}

let state: SyncState = { phase: 'idle', lastSyncAt: null, message: null, queuedPhotos: 0 }
const listeners = new Set<() => void>()

function setState(patch: Partial<SyncState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export const syncStore = {
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  get: () => state,
}

// ---------------------------------------------------------------- photos

async function uploadQueuedPhotos(): Promise<void> {
  const waiting = await db.photos.where('upload').equals(1).toArray()
  for (const photo of waiting) {
    if (photo.deleted_at) {
      await db.photos.delete(photo.uid) // never reached the PC: nothing to tell it
      continue
    }
    if (!photo.blob) continue
    const form = new FormData()
    form.append('files', photo.blob, photo.original || `${photo.uid}.jpg`)
    form.append('uid', photo.uid)
    if (photo.taken_at) form.append('taken_at', photo.taken_at)
    if (photo.origin) form.append('origin', photo.origin)
    if (photo.fingerprint) form.append('fingerprint', photo.fingerprint)
    // Recognised (or even recorded) here before the PC saw it: the PC row starts in that state
    form.append('status', photo.status)
    if (photo.result_text) form.append('result_text', photo.result_text)
    form.append('date', photo.date)
    await api('/api/meals/upload', { method: 'POST', body: form, timeoutMs: 60000 })
    // The PC holds the image now. Keep the full image until the photo is recorded (recognition may still
    // need it); status and result travel with the push that follows, so the row stays dirty.
    await db.photos.update(photo.uid, { upload: 0, ...(photo.status === 'imported' ? { blob: null } : {}) })
  }
}

async function countQueued() {
  setState({ queuedPhotos: await db.photos.where('upload').equals(1).count() })
}

// ---------------------------------------------------------------- push / pull

interface PushResult {
  applied: number
  skipped: { kind: SyncKind; uid: string; reason: string; row: Record<string, unknown> | null }[]
  rev: number
}

const strip = <T extends SyncMeta>(row: T) => {
  const { dirty: _d, blob: _b, thumb: _t, rev: _r, ...rest } = row as T & { blob?: unknown; thumb?: unknown }
  return rest
}

async function push(): Promise<void> {
  const changes: Partial<Record<SyncKind, object[]>> = {}
  const snapshot = new Map<string, string>() // uid → updated_at at push time
  for (const kind of ['diet', 'workout', 'body'] as const) {
    const rows = await db.table(KIND_TABLE[kind]).where('dirty').equals(1).toArray()
    if (rows.length) changes[kind] = rows.map(strip)
    rows.forEach((r) => snapshot.set(r.uid, r.updated_at))
  }
  const settings = await db.settings.where('dirty').equals(1).toArray()
  for (const row of settings) {
    const kind = row.uid as 'profile' | 'goals'
    changes[kind] = [strip(row)]
    snapshot.set(row.uid, row.updated_at)
  }
  // Photos: metadata (incl. the recognition result) of photos the PC already has; new ones go through upload first
  const photos = (await db.photos.where('dirty').equals(1).toArray()).filter((p) => !p.upload)
  if (photos.length) {
    changes.meal_photo = photos.map((p) => {
      const { uid, date, meal_type, status, result_text, error, deleted_at, updated_at } = p
      return { uid, date, meal_type, status, result_text, error, deleted_at, updated_at }
    })
    photos.forEach((p) => snapshot.set(p.uid, p.updated_at))
  }
  if (!Object.keys(changes).length) return

  const result = await api<PushResult>('/api/sync/push', { method: 'POST', json: { changes } })

  const serverWon = new Map(result.skipped.map((s) => [s.uid, s]))
  for (const [kind, rows] of Object.entries(changes) as [SyncKind, SyncMeta[]][]) {
    const table = db.table(KIND_TABLE[kind])
    for (const row of rows) {
      const local = await table.get(row.uid)
      if (!local || local.updated_at !== snapshot.get(row.uid)) continue // edited again meanwhile: push next round
      const lost = serverWon.get(row.uid)
      if (lost?.row) await table.put({ ...local, ...lost.row, dirty: 0 })
      else await table.update(row.uid, { dirty: 0 })
    }
  }
}

async function pull(): Promise<void> {
  const since = await kvGet<number>('lastRev', 0)
  const data = await api<{ rev: number; changes: Record<SyncKind, (SyncMeta & Record<string, unknown>)[]> }>(
    `/api/sync/pull?since=${since}`,
    { timeoutMs: 60000 },
  )
  await db.transaction('rw', [db.diet, db.workout, db.body, db.photos, db.settings], async () => {
    for (const [kind, rows] of Object.entries(data.changes) as [SyncKind, (SyncMeta & Record<string, unknown>)[]][]) {
      const table = db.table(KIND_TABLE[kind])
      for (const row of rows) {
        const local = (await table.get(row.uid)) as (SyncMeta & Partial<PhotoRow>) | undefined
        // A local edit newer than the server's copy wins; it goes up with the next push
        if (local?.dirty && local.updated_at > row.updated_at) continue
        const keep = kind === 'meal_photo' && local ? { thumb: local.thumb ?? null, blob: local.blob ?? null, upload: local.upload ?? 0 } : {}
        await table.put({ ...row, ...keep, dirty: 0 })
      }
    }
  })
  await kvSet('lastRev', data.rev)
}

// ---------------------------------------------------------------- driver

let running: Promise<void> | null = null
let again = false

export function syncNow(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      await round()
    } while (again)
  })().finally(() => {
    running = null
  })
  return running
}

async function round() {
  await countQueued()
  if (!hasServer()) {
    setState({ phase: 'unpaired', message: '还没连接电脑' })
    return
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setState({ phase: 'offline', message: '没有网络，改动先存在本机' })
    return
  }
  setState({ phase: 'syncing', message: null })
  try {
    await uploadQueuedPhotos()
    await push()
    await pull()
    await syncAiSettings()
    await countQueued()
    setState({ phase: 'idle', lastSyncAt: Date.now(), message: null })
  } catch (error) {
    const offline = error instanceof ApiError && error.status === 0
    setState({ phase: offline ? 'offline' : 'error', message: (error as Error).message })
  }
}

/** API settings live on every device; the later edit wins. */
async function syncAiSettings(): Promise<void> {
  const local = await getAiSettings()
  let remote: { values: AiValues; updated_at: string }
  try {
    remote = await api('/api/settings/ai')
  } catch (e) {
    // A PC still running an older server, or with the access token switched off: keep the local copy
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return
    throw e
  }
  if (local.dirty && (!remote.updated_at || local.updated_at > remote.updated_at)) {
    await api('/api/settings', { method: 'PUT', json: { values: local.values, updated_at: local.updated_at } })
    await markAiSettingsSent(local.updated_at)
  } else if (remote.updated_at && remote.updated_at !== local.updated_at) {
    await setAiSettings(remote.values, { fromPc: { updated_at: remote.updated_at } })
  }
}

let debounce: ReturnType<typeof setTimeout> | undefined

export function startSync(): () => void {
  setLocalChangeListener(() => {
    clearTimeout(debounce)
    debounce = setTimeout(() => void syncNow(), 1200)
    void countQueued()
  })
  const kick = () => document.visibilityState === 'visible' && void syncNow()
  window.addEventListener('online', kick)
  window.addEventListener('focus', kick)
  document.addEventListener('visibilitychange', kick)
  const timer = setInterval(kick, 60000)
  void syncNow()
  return () => {
    window.removeEventListener('online', kick)
    window.removeEventListener('focus', kick)
    document.removeEventListener('visibilitychange', kick)
    clearInterval(timer)
  }
}

/** Forget everything synced and pull it all again (after pairing with a different PC). */
export async function resetAndResync(): Promise<void> {
  await db.transaction('rw', [db.diet, db.workout, db.body, db.photos, db.settings, db.kv], async () => {
    await Promise.all([db.diet.clear(), db.workout.clear(), db.body.clear(), db.settings.clear()])
    await db.photos.filter((p) => !p.upload).delete()
    await kvSet('lastRev', 0)
  })
  await syncNow()
}
