import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { photoUrl } from '../lib/api'
import { db } from '../lib/db'
import { cx } from './kit'

/** A meal photo: the local preview if this device has one, otherwise the copy on the PC. */
export function PhotoImg({ uid, className, alt = '' }: { uid: string; className?: string; alt?: string }) {
  const thumb = useLiveQuery(async () => (await db.photos.get(uid))?.thumb ?? null, [uid])
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (thumb) {
      const url = URL.createObjectURL(thumb)
      setSrc(url)
      return () => URL.revokeObjectURL(url)
    }
    if (thumb === null) setSrc(photoUrl(uid))
  }, [thumb, uid])
  if (!src || failed) return <div className={cx('bg-sunken', className)} aria-hidden="true" />
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className={cx('object-cover', className)} />
}
