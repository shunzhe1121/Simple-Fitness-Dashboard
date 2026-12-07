// Turning picked gallery photos into local photos (recognised here, uploaded to the PC later), filed by when they were taken.
// Order of truth for the time: EXIF DateTimeOriginal → the file's modified time → now.
// Compression drops EXIF, so the time is read first and travels as `taken_at`.

import exifr from 'exifr'
import { localIso } from './dates'
import { alive, db, newUid, nowUtc, localStamp } from './db'
import { deviceId } from './device'
import { mealTypeFor } from './rules'
import type { PhotoRow } from './types'

const MAX_SIDE = 1280
const THUMB_SIDE = 360

async function readTakenAt(file: File): Promise<string> {
  try {
    const exif = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate'])
    const when: unknown = exif?.DateTimeOriginal ?? exif?.CreateDate
    if (when instanceof Date && !Number.isNaN(when.getTime())) return localIso(when)
  } catch {
    /* no EXIF (screenshots, some pickers strip it) */
  }
  return localIso(new Date(file.lastModified || Date.now()))
}

async function resize(file: Blob, side: number, quality: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片压缩失败'))), 'image/jpeg', quality),
  )
}

/**
 * Size plus a 53-bit hash of the file's bytes. Plain JS on purpose: crypto.subtle is missing on
 * plain-http LAN pages, and at personal scale a 53-bit hash will not collide.
 */
export async function fingerprintOf(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 2654435761)
    h2 = Math.imul(h2 ^ bytes[i], 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return `${file.size}-${hash.toString(16)}`
}

/**
 * Store picked files locally, oldest first, to be recognised on this device and uploaded later. A picture that was added before
 * (on any device, once synced) or twice in the same pick is skipped.
 */
export async function queuePhotos(files: File[]): Promise<{ added: PhotoRow[]; skipped: number }> {
  const rows: PhotoRow[] = []
  const origin = await deviceId()
  const seen = new Set<string>()
  let skipped = 0
  for (const file of files) {
    const fingerprint = await fingerprintOf(file)
    const earlier = alive(await db.photos.where('fingerprint').equals(fingerprint).toArray())
    if (seen.has(fingerprint) || earlier.length) {
      skipped++
      continue
    }
    seen.add(fingerprint)
    const taken_at = await readTakenAt(file)
    const [blob, thumb] = await Promise.all([resize(file, MAX_SIDE, 0.85), resize(file, THUMB_SIDE, 0.8)])
    rows.push({
      uid: newUid(),
      date: taken_at.slice(0, 10),
      taken_at,
      meal_type: mealTypeFor(taken_at),
      original: file.name,
      status: 'pending',
      upload: 1,
      origin,
      fingerprint,
      blob,
      thumb,
      created_at: localStamp(),
      updated_at: nowUtc(),
      dirty: 1,
    })
  }
  rows.sort((a, b) => (a.taken_at! < b.taken_at! ? -1 : 1))
  await db.photos.bulkPut(rows)
  return { added: rows, skipped }
}
