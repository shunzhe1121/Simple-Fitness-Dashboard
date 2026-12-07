// A stable id for this install (phone app or browser). Photos remember which device added them,
// and only that device sends them for recognition, so two devices never pay for the same photo twice.
import { kvGet, kvSet, newUid } from './db'

let cached: string | null = null

export async function deviceId(): Promise<string> {
  if (cached) return cached
  let id = await kvGet<string | null>('device_id', null)
  if (!id) {
    id = newUid()
    await kvSet('device_id', id)
  }
  cached = id
  return id
}

/** Synchronous read after the app has started (App awaits deviceId() before rendering). */
export function knownDeviceId(): string | null {
  return cached
}
