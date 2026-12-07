// Check a batch of photos before they become diet records.
// Photos are already filed by when they were taken and recognised on this device, one photo at a time,
// so each photo keeps its own day and meal; no PC is needed. Nothing is recorded until "记下" is pressed.
// No duplicates across devices: only the device that added a photo sends it for recognition (others
// wait for the result through sync), and items from a photo get ids derived from the photo, so
// recording the same photo on two devices writes the same rows.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { RecognizeError, aiReady, getAiSettings, onAiSettingsChange, recognizePhoto } from '../lib/ai'
import { hasServer, photoUrl } from '../lib/api'
import { clock, monthDay, weekday } from '../lib/dates'
import { db, remove, save } from '../lib/db'
import { knownDeviceId } from '../lib/device'
import { useOpenPhotos } from '../lib/hooks'
import { parseFoods } from '../lib/parse'
import { dateStore, go } from '../lib/router'
import { mealOrder } from '../lib/rules'
import type { DietDraft, DietRow, PhotoRow } from '../lib/types'
import { IconChevron, IconPlus, IconTrash } from '../ui/icons'
import { PhotoImg } from '../ui/PhotoImg'
import { Check, CommitButton, Empty, cx, fmt, toast } from '../ui/kit'
import { FoodSheet } from './FoodSheet'

type Phase = 'elsewhere' | 'recognizing' | 'ready' | 'failed'

/** The image to send: the copy kept on this device, else the PC's (a photo added before this version). */
async function imageOf(p: PhotoRow): Promise<Blob> {
  if (p.blob) return p.blob
  const url = hasServer() ? photoUrl(p.uid) : null
  if (!url) throw new RecognizeError('这张照片只存在电脑上，连上电脑后再识别')
  const res = await fetch(url)
  if (!res.ok) throw new RecognizeError('从电脑取这张照片失败')
  return res.blob()
}

export function Review({ onPickMore }: { onPickMore: () => void }) {
  const photos = useOpenPhotos()
  const [aiOk, setAiOk] = useState<boolean | null>(null)
  useEffect(() => {
    const check = () => void getAiSettings().then((s) => setAiOk(aiReady(s.values)))
    check()
    return onAiSettingsChange(check)
  }, [])
  const [drafts, setDrafts] = useState<Record<string, DietDraft[]>>({})
  const [phase, setPhase] = useState<Record<string, Phase>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<{ photo: string; index: number | null } | null>(null)
  const [takenOver, setTakenOver] = useState<Set<string>>(new Set())
  const started = useRef(new Set<string>())
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )

  // Recognise uploaded photos, two at a time
  useEffect(() => {
    if (!photos || aiOk === null) return
    const me = knownDeviceId()
    const hasResult = (p: PhotoRow) => p.status === 'analyzed' && !!p.result_text
    // Mine (or added before devices were told apart, or taken over): recognise. Someone else's: wait for its result.
    const mine = (p: PhotoRow) => !p.origin || p.origin === me || takenOver.has(p.uid)
    const fresh = photos.filter((p) => !started.current.has(p.uid))
    const todo = fresh.filter((p) => hasResult(p) || (mine(p) && aiOk))
    // No model configured yet: say so on the photos this device would recognise; the effect reruns once it is set
    const blocked = fresh.filter((p) => !hasResult(p) && mine(p) && !aiOk)
    if (blocked.length) {
      setPhase((s) => ({ ...s, ...Object.fromEntries(blocked.map((p) => [p.uid, 'failed' as Phase])) }))
      setErrors((s) => ({ ...s, ...Object.fromEntries(blocked.map((p) => [p.uid, '还没配置 AI 模型，可以先手动填'])) }))
    }
    const others = fresh.filter((p) => !hasResult(p) && !mine(p))
    if (others.length) setPhase((s) => ({ ...s, ...Object.fromEntries(others.filter((p) => !s[p.uid]).map((p) => [p.uid, 'elsewhere' as Phase])) }))
    if (!todo.length) return
    todo.forEach((p) => started.current.add(p.uid))
    // Results are kept even if the photo list refreshes mid-way (a pull after recognition does that)
    const one = async (p: PhotoRow) => {
      setPhase((s) => ({ ...s, [p.uid]: 'recognizing' }))
      try {
        let text = p.status === 'analyzed' ? p.result_text : null
        if (!text) {
          text = await recognizePhoto(await imageOf(p), p.meal_type)
          // Keep the result on the photo: other devices read it from there instead of asking the model again
          const current = await db.photos.get(p.uid)
          if (current && current.status !== 'imported') await save<PhotoRow>('photos', { ...current, status: 'analyzed', result_text: text, error: null })
        }
        const items: DietDraft[] = parseFoods(text).map((f) => ({ ...f, date: p.date }))
        if (!mounted.current) return
        const filed = items.map((d, i) => ({ ...d, uid: `${p.uid}-${i}`, date: p.date, meal_type: d.meal_type ?? p.meal_type, photo_uid: p.uid, source: 'photo' }))
        setDrafts((s) => ({ ...s, [p.uid]: filed }))
        setPhase((s) => ({ ...s, [p.uid]: filed.length ? 'ready' : 'failed' }))
        if (!filed.length) setErrors((s) => ({ ...s, [p.uid]: '没认出食物，可以手动填' }))
        else setPicked((s) => new Set(s).add(p.uid))
      } catch (e) {
        if (!mounted.current) return
        started.current.delete(p.uid)
        const current = await db.photos.get(p.uid)
        if (current && current.status === 'pending') await save<PhotoRow>('photos', { ...current, status: 'failed', error: (e as Error).message })
        setPhase((s) => ({ ...s, [p.uid]: 'failed' }))
        setErrors((s) => ({ ...s, [p.uid]: (e as Error).message }))
      }
    }
    ;(async () => {
      const queue = [...todo]
      const worker = async () => {
        for (let p = queue.shift(); p && mounted.current; p = queue.shift()) await one(p)
      }
      await Promise.all([worker(), worker()])
    })()
  }, [photos, takenOver, aiOk])

  const days = useMemo(() => {
    const by = new Map<string, PhotoRow[]>()
    for (const p of photos ?? []) by.set(p.date, [...(by.get(p.date) ?? []), p])
    return [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
  }, [photos])

  const toggle = (uid: string) =>
    setPicked((s) => {
      const n = new Set(s)
      if (n.has(uid)) n.delete(uid)
      else n.add(uid)
      return n
    })
  const toggleDay = (list: PhotoRow[]) =>
    setPicked((s) => {
      const n = new Set(s)
      const ready = list.filter((p) => drafts[p.uid]?.length)
      const all = ready.every((p) => n.has(p.uid))
      ready.forEach((p) => (all ? n.delete(p.uid) : n.add(p.uid)))
      return n
    })

  const chosen = [...picked].flatMap((uid) => drafts[uid] ?? [])
  const total = chosen.reduce((s, d) => s + (d.calories ?? 0), 0)
  const busy = Object.values(phase).some((p) => p === 'recognizing')

  const commit = async () => {
    let count = 0
    let already = 0
    for (const uid of picked) {
      // Read the photo fresh: another device may have recorded it since this screen opened
      const current = await db.photos.get(uid)
      if (!current || current.deleted_at || current.status === 'imported') {
        already++
        continue
      }
      for (const d of drafts[uid] ?? []) {
        await save<DietRow>('diet', d)
        count++
      }
      // Once the PC has the image, the full-size copy here is no longer needed
      await save<PhotoRow>('photos', { ...current, status: 'imported', ...(current.upload ? {} : { blob: null }) })
    }
    const lastDay = [...picked].map((uid) => photos?.find((p) => p.uid === uid)?.date).sort().pop()
    toast.ok(already ? `已记下 ${count} 条；${already} 张在另一台设备上记过了` : `已记下 ${count} 条`)
    setTimeout(() => {
      if (lastDay) dateStore.set(lastDay)
      go('today')
    }, 700)
  }

  const editingDraft = editing ? (editing.index === null ? null : drafts[editing.photo]?.[editing.index] ?? null) : null
  const photoOf = (uid: string) => photos?.find((p) => p.uid === uid)

  return (
    <div className="safe-top flex min-h-full flex-col">
      <header className="flex items-center gap-2 px-2 pb-2 pt-3 md:px-0 md:pt-8">
        <button type="button" aria-label="返回" onClick={() => go('today')} className="grid h-11 w-11 place-items-center text-ink-2">
          <IconChevron dir="left" />
        </button>
        <div className="flex-1">
          <h1 className="text-[18px] font-bold">核对这一批</h1>
          <p className="text-[12px] text-ink-3">
            {photos?.length ?? 0} 张照片 · 按拍摄时间分到 {days.length} 天
          </p>
        </div>
        <button type="button" onClick={onPickMore} className="h-10 rounded-full border border-line-strong px-4 text-[13px]">
          再选几张
        </button>
      </header>

      {aiOk === false && (
        <p className="mx-4 mb-2 rounded-2xl bg-sunken px-4 py-3 text-[13px] leading-relaxed text-ink-2 md:mx-0">
          还没配置 AI 模型，照片先存在本机。在「我的 → AI 与手表设置」里填好 API Key 就会自动识别；也可以先手动填。
        </p>
      )}

      {photos && photos.length === 0 && (
        <Empty title="没有要核对的照片">
          <button type="button" onClick={onPickMore} className="font-semibold text-ink underline underline-offset-4">
            从相册挑几张
          </button>
        </Empty>
      )}

      <div className="flex-1 px-4 pb-36 md:px-0">
        {days.map(([date, list]) => {
          const ready = list.filter((p) => drafts[p.uid]?.length)
          const on = ready.filter((p) => picked.has(p.uid)).length
          const state = on === 0 ? 'off' : on === ready.length ? 'on' : 'some'
          const kcal = list.filter((p) => picked.has(p.uid)).flatMap((p) => drafts[p.uid] ?? []).reduce((s, d) => s + (d.calories ?? 0), 0)
          const sorted = [...list].sort((a, b) => mealOrder(a.meal_type) - mealOrder(b.meal_type) || ((a.taken_at ?? '') < (b.taken_at ?? '') ? -1 : 1))
          return (
            <section key={date} className="mt-4">
              <div className="mb-2 flex items-center gap-3">
                <Check state={ready.length ? state : 'off'} onChange={() => toggleDay(list)} label={`选中${monthDay(date)}的全部照片`} />
                <h2 className="text-[15px] font-bold">
                  {monthDay(date)} <span className="font-medium text-ink-3">{weekday(date)}</span>
                </h2>
                <span className="num ml-auto text-[13px] text-ink-3">{fmt(kcal)} kcal</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {sorted.map((p) => (
                  <PhotoCard
                    key={p.uid}
                    photo={p}
                    phase={phase[p.uid] ?? 'recognizing'}
                    error={errors[p.uid]}
                    items={drafts[p.uid] ?? []}
                    picked={picked.has(p.uid)}
                    onToggle={() => toggle(p.uid)}
                    onEdit={(index) => setEditing({ photo: p.uid, index })}
                    onTakeOver={() => setTakenOver((s) => new Set(s).add(p.uid))}
                    onDiscard={async () => {
                      await remove('photos', p.uid)
                      setPicked((s) => {
                        const n = new Set(s)
                        n.delete(p.uid)
                        return n
                      })
                    }}
                  />
                ))}
              </div>
            </section>
          )
        })}
      </div>

      {photos && photos.length > 0 && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-4 pt-3 backdrop-blur md:static md:mt-4 md:rounded-[var(--radius-card)] md:border-0 md:bg-transparent md:p-0">
          <CommitButton
            className="mb-3"
            disabled={!chosen.length}
            label={
              busy && !chosen.length ? (
                '正在识别…'
              ) : (
                <>
                  记下 {chosen.length} 条 · <span className="num">{fmt(total)}</span> kcal
                </>
              )
            }
            doneLabel={`已记下 ${chosen.length} 条`}
            run={commit}
          />
        </div>
      )}

      <FoodSheet
        open={!!editing}
        title={editing?.index === null ? '加一项' : '修改这一项'}
        initial={
          editing
            ? (editingDraft ?? { date: photoOf(editing.photo)?.date ?? '', meal_type: photoOf(editing.photo)?.meal_type, food_name: '', photo_uid: editing.photo, source: 'photo' })
            : null
        }
        onClose={() => setEditing(null)}
        onSave={(d) => {
          const { photo, index } = editing!
          setDrafts((s) => {
            const list = [...(s[photo] ?? [])]
            if (index === null) list.push({ ...d, photo_uid: photo })
            else list[index] = { ...list[index], ...d } // keep uid, date, meal and photo link
            return { ...s, [photo]: list }
          })
          setPhase((s) => ({ ...s, [photo]: 'ready' }))
          setPicked((s) => new Set(s).add(photo))
          setEditing(null)
        }}
        onDelete={
          editing?.index != null
            ? () => {
                const { photo, index } = editing
                setDrafts((s) => ({ ...s, [photo]: (s[photo] ?? []).filter((_, i) => i !== index) }))
                setEditing(null)
              }
            : undefined
        }
      />
    </div>
  )
}

function PhotoCard({
  photo,
  phase,
  error,
  items,
  picked,
  onToggle,
  onEdit,
  onTakeOver,
  onDiscard,
}: {
  photo: PhotoRow
  phase: Phase
  error?: string
  items: DietDraft[]
  picked: boolean
  onToggle: () => void
  onEdit: (index: number | null) => void
  onTakeOver: () => void
  onDiscard: () => void
}) {
  const kcal = items.reduce((s, d) => s + (d.calories ?? 0), 0)
  return (
    <motion.article layout className={cx('overflow-hidden rounded-[var(--radius-card)] bg-surface transition-opacity', !picked && items.length > 0 && 'opacity-60')}>
      <div className="relative">
        <PhotoImg uid={photo.uid} className="h-[150px] w-full" alt={`${photo.meal_type ?? ''}的照片`} />
        <span className="absolute bottom-2 left-2 rounded-full bg-[rgba(15,24,34,0.72)] px-2.5 py-1 text-[12px] text-white">
          {photo.meal_type ?? '未分餐'}
          {photo.taken_at && (
            <>
              {' · '}
              <span className="num">{clock(photo.taken_at)}</span>
            </>
          )}
        </span>
        {items.length > 0 && (
          <span className="absolute right-1 top-1 rounded-full bg-surface/90">
            <Check state={picked ? 'on' : 'off'} onChange={onToggle} label="记下这张" />
          </span>
        )}
        <AnimatePresence>
          {phase === 'recognizing' && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 grid place-items-center bg-[rgba(15,24,34,0.35)]">
              <motion.span className="h-1 w-24 overflow-hidden rounded-full bg-white/30">
                <motion.span className="block h-full w-1/3 rounded-full bg-white" animate={{ x: ['-100%', '300%'] }} transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }} />
              </motion.span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="px-3 pb-2 pt-1">
        {phase === 'elsewhere' && (
          <p className="flex items-center gap-2 py-2 text-[13px] text-ink-3">
            <span className="flex-1">在添加它的那台设备上识别，结果会同步过来</span>
            <button type="button" onClick={onTakeOver} className="h-8 shrink-0 rounded-full bg-sunken px-3 text-[12px] font-semibold text-ink-2">
              在这台识别
            </button>
          </p>
        )}
        {phase === 'recognizing' && <p className="py-2 text-[13px] text-ink-3">正在识别…</p>}
        {phase === 'failed' && !items.length && <p className="py-2 text-[13px] text-warn">{error ?? '没认出来'}</p>}
        <ul>
          {items.map((d, i) => (
            <li key={i}>
              <button type="button" onClick={() => onEdit(i)} className="flex w-full items-center gap-2 border-b border-line py-2.5 text-left last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] leading-snug">{d.food_name}</span>
                  {d.amount && <span className="block truncate text-[12px] text-ink-3">{d.amount}</span>}
                </span>
                {d.calories == null ? <span className="rounded-md bg-fat/20 px-1.5 py-0.5 text-[11px] font-semibold text-warn">热量?</span> : <span className="num text-[15px] font-semibold">{fmt(d.calories)}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-1 pt-1">
          <button type="button" onClick={() => onEdit(null)} className="flex h-10 items-center gap-1 rounded-lg px-2 text-[13px] text-ink-2">
            <IconPlus size={16} />
            加一项
          </button>
          {items.length > 0 && <span className="num ml-auto pr-1 text-[12px] text-ink-3">{fmt(kcal)} kcal</span>}
          <button type="button" aria-label="不要这张照片" onClick={onDiscard} className={cx('grid h-10 w-10 place-items-center text-ink-3', !items.length && 'ml-auto')}>
            <IconTrash size={17} />
          </button>
        </div>
      </div>
    </motion.article>
  )
}
