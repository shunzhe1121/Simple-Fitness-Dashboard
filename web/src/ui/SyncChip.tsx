import { motion } from 'motion/react'
import { useSync } from '../lib/hooks'
import { syncNow } from '../lib/sync'
import { IconSync } from './icons'
import { cx } from './kit'

/** Where the data stands: synced with the PC, waiting, or on this device only. Tap to sync now. */
export function SyncChip() {
  const s = useSync()
  const text = {
    idle: s.lastSyncAt ? '已同步' : '准备同步',
    syncing: '同步中',
    offline: '离线，先存本机',
    unpaired: '未连接电脑',
    error: '同步出错',
  }[s.phase]
  const dot = { idle: 'bg-good', syncing: 'bg-ink-2 animate-pulse', offline: 'bg-ink-3', unpaired: 'bg-ink-3', error: 'bg-bad' }[s.phase]
  return (
    <button
      type="button"
      onClick={() => void syncNow()}
      title={s.message ?? undefined}
      className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[12px] text-ink-2"
    >
      {s.phase === 'syncing' ? (
        <motion.span animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1, ease: 'linear' }} className="text-carbs">
          <IconSync size={14} />
        </motion.span>
      ) : (
        <span className={cx('h-[7px] w-[7px] rounded-full', dot)} />
      )}
      {text}
      {s.queuedPhotos > 0 && <span className="num text-ink-3">· {s.queuedPhotos} 张待传</span>}
    </button>
  )
}
