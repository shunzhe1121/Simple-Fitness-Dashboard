// Turning picked gallery photos into queued uploads, filed by when they were taken.
// Order of truth for the time: EXIF DateTimeOriginal → the file's modified time → now.
// Compression drops EXIF, so the time is read first and travels as `taken_at`.

import exifr from 'exifr'
import { localIso } from './dates'
import { db, newUid, nowUtc, localStamp } from './db'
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

/** Store picked files locally as queued photos. Returns the new rows, oldest first. */
export async function queuePhotos(files: File[]): Promise<PhotoRow[]> {
  const rows: PhotoRow[] = []
  for (const file of files) {
    const taken_at = await readTakenAt(file)
    const [blob, thumb] = await Promise.all([resize(file, MAX_SIDE, 0.85), resize(file, THUMB_SIDE, 0.8)])
    rows.push({
      uid: newUid(),
      date: taken_at.slice(0, 10),
      taken_at,
      meal_type: mealTypeFor(taken_at),
      original: file.name,
      status: 'queued',
      blob,
      thumb,
      created_at: localStamp(),
      updated_at: nowUtc(),
      dirty: 1,
    })
  }
  rows.sort((a, b) => (a.taken_at! < b.taken_at! ? -1 : 1))
  await db.photos.bulkPut(rows)
  return rows
}
