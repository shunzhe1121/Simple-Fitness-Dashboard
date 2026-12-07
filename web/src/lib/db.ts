// Local store. Every device keeps a full copy of the data; sync.ts keeps it in line with the PC.
// Writes go through `save` / `remove` so every change is stamped and marked dirty in one place.

import Dexie, { type Table } from 'dexie'
import type { BodyRow, DietRow, GoalsRow, PhotoRow, ProfileRow, SyncMeta, WorkoutRow } from './types'

export interface KV {
  key: string
  value: unknown
}

class LocalDB extends Dexie {
  diet!: Table<DietRow, string>
  workout!: Table<WorkoutRow, string>
  body!: Table<BodyRow, string>
  photos!: Table<PhotoRow, string>
  settings!: Table<ProfileRow | GoalsRow, string>
  kv!: Table<KV, string>

  constructor() {
    super('fitness-recorder')
    this.version(1).stores({
      diet: 'uid, date, dirty, updated_at',
      workout: 'uid, date, dirty, updated_at',
      body: 'uid, date, dirty, updated_at',
      photos: 'uid, date, status, dirty',
      settings: 'uid, dirty',
      kv: 'key',
    })
    this.version(2).stores({ photos: 'uid, date, status, dirty, fingerprint' })
    // Recognition no longer waits for the PC: 'queued' meant "not uploaded yet", now the upload flag says that
    this.version(3)
      .stores({ photos: 'uid, date, status, dirty, fingerprint, upload' })
      .upgrade((tx) =>
        tx
          .table('photos')
          .toCollection()
          .modify((p: { status: string; upload?: number }) => {
            p.upload = p.status === 'queued' ? 1 : 0
            if (p.status === 'queued') p.status = 'pending'
          }),
      )
  }
}

export const db = new LocalDB()

export type TableName = 'diet' | 'workout' | 'body' | 'photos' | 'settings'

export function nowUtc(): string {
  return new Date().toISOString() // 2026-12-06T07:13:00.123Z, same shape the server uses
}

export function newUid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return crypto.randomUUID().replace(/-/g, '')
  // Insecure contexts (plain-http LAN pages) lack randomUUID
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Local wall-clock time 'YYYY-MM-DD HH:MM:SS', the server's created_at format. */
export function localStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

let onLocalChange: () => void = () => {}
/** sync.ts registers itself here so a local edit schedules a push. */
export function setLocalChangeListener(fn: () => void) {
  onLocalChange = fn
}

/** Create or update a row: stamps updated_at, marks it dirty, notifies sync. */
export async function save<T extends SyncMeta>(table: TableName, row: Partial<T> & { uid?: string }): Promise<T> {
  const t = db.table(table)
  const existing = row.uid ? await t.get(row.uid) : undefined
  const next = {
    ...(existing ?? { created_at: localStamp() }),
    ...row,
    uid: row.uid ?? newUid(),
    updated_at: nowUtc(),
    dirty: 1,
  } as unknown as T
  await t.put(next)
  onLocalChange()
  return next
}

/** Soft delete: the tombstone travels to the other devices. */
export async function remove(table: TableName, uid: string): Promise<void> {
  const t = db.table(table)
  const existing = await t.get(uid)
  if (!existing) return
  await t.put({ ...existing, deleted_at: localStamp(), updated_at: nowUtc(), dirty: 1 })
  onLocalChange()
}

export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const row = await db.kv.get(key)
  return (row?.value as T) ?? fallback
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value })
}

export const alive = <T extends SyncMeta>(rows: T[]) => rows.filter((r) => !r.deleted_at)
