import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { addDays, clock, daysBetween, monthDay, relativeLabel, todayStr, weekday } from '../lib/dates'
import { remove, save } from '../lib/db'
import { useDay, useGoals, useOpenPhotos, useRange, type DayData } from '../lib/hooks'
import { go, useSelectedDate } from '../lib/router'
import { mealOrder } from '../lib/rules'
import type { DietRow, PhotoRow, WorkoutRow } from '../lib/types'
import { IconChevron, IconDumbbell, IconScale } from '../ui/icons'
import { PhotoImg } from '../ui/PhotoImg'
import { SyncChip } from '../ui/SyncChip'
import { Card, Empty, Rolling, cx, fmt, toast } from '../ui/kit'
import { FoodSheet } from './FoodSheet'
import { BodySheet, WorkoutSheet } from './RecordSheets'

export function Today({ onAdd }: { onAdd: () => void }) {
  const today = todayStr()
  const [date, setDate] = useSelectedDate(today)
  const day = useDay(date)
  const [editing, setEditing] = useState<DietRow | null>(null)
  const [workout, setWorkout] = useState<WorkoutRow | null | undefined>(undefined)
  const [bodyOpen, setBodyOpen] = useState(false)

  return (
    <div className="safe-top px-4 [--pt-safe:16px] md:px-0 md:[--pt-safe:32px]">
      <header className="flex items-end justify-between gap-3 pb-3">
        <div>
          <p className="text-[13px] text-ink-3">{Math.abs(daysBetween(today, date)) <= 1 ? relativeLabel(date, today) : `${date.slice(0, 4)}年`}</p>
          <h1 className="text-[26px] font-bold leading-tight tracking-wide">
            {monthDay(date)}
            <span className="ml-2 text-[15px] font-medium text-ink-3">{weekday(date)}</span>
          </h1>
        </div>
        <SyncChip />
      </header>

      <WeekStrip date={date} today={today} onPick={(d) => setDate(d === today ? null : d)} />

      <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:items-start md:gap-5">
        <div className="grid gap-3">
          {day && <SummaryCard day={day} isToday={date === today} />}
          <PendingPhotos />
        </div>
        <div className="grid gap-3">
          {day && <Timeline day={day} onEdit={setEditing} onAdd={onAdd} />}
          {day && <Extras day={day} onWorkout={setWorkout} onBody={() => setBodyOpen(true)} />}
        </div>
      </div>

      <FoodSheet
        open={!!editing}
        title="编辑这一项"
        initial={editing}
        onClose={() => setEditing(null)}
        onSave={async (d) => {
          await save<DietRow>('diet', { ...editing!, ...d })
          setEditing(null)
          toast.ok('已更新')
        }}
        onDelete={async () => {
          await remove('diet', editing!.uid)
          setEditing(null)
          toast.ok('已删除')
        }}
      />
      <WorkoutSheet open={workout !== undefined} onClose={() => setWorkout(undefined)} date={date} row={workout} />
      <BodySheet open={bodyOpen} onClose={() => setBodyOpen(false)} date={date} />
    </div>
  )
}

// ---------------------------------------------------------------- week strip

function WeekStrip({ date, today, onPick }: { date: string; today: string; onPick: (d: string) => void }) {
  // Seven days ending today, or ending at the picked day when it is further back
  const end = date < addDays(today, -6) ? addDays(date, 3) : today
  const start = addDays(end, -6)
  const bars = useRange(start, end)
  const shift = (n: number) => onPick(addDays(date, n))
  return (
    <div className="flex items-center gap-1">
      <button type="button" aria-label="前一天" onClick={() => shift(-1)} className="grid h-11 w-8 place-items-center text-ink-3">
        <IconChevron dir="left" size={18} />
      </button>
      <div className="grid flex-1 grid-cols-7 gap-1.5">
        {(bars ?? []).map((b) => {
          const ratio = b.target ? Math.min(b.intake / b.target, 1.15) : b.intake ? 0.5 : 0
          const active = b.date === date
          return (
            <button
              key={b.date}
              type="button"
              onClick={() => onPick(b.date)}
              aria-pressed={active}
              aria-label={`${monthDay(b.date)}，摄入 ${fmt(b.intake)} kcal`}
              className="flex flex-col items-center gap-1 rounded-xl py-1 text-[11px] text-ink-3"
            >
              <span className={cx(active && 'font-bold text-ink')}>{weekday(b.date, true)}</span>
              <span className={cx('relative flex h-10 w-[30px] items-end overflow-hidden rounded-[9px] bg-sunken', active && 'outline outline-2 outline-offset-2 outline-accent')}>
                <motion.span
                  className={cx('block w-full', active ? 'bg-accent' : ratio > 1 ? 'bg-[repeating-linear-gradient(-45deg,var(--ink-2)_0_4px,var(--ink-3)_4px_8px)]' : 'bg-ink-3/45')}
                  initial={{ height: 0 }}
                  animate={{ height: `${Math.min(ratio, 1) * 100}%` }}
                  transition={{ duration: 0.6, ease: [0.2, 0.7, 0.2, 1] }}
                />
              </span>
              <span className={cx('num', active && 'font-bold text-ink')}>{Number(b.date.slice(8))}</span>
            </button>
          )
        })}
      </div>
      <button type="button" aria-label="后一天" disabled={date >= today} onClick={() => shift(1)} className="grid h-11 w-8 place-items-center text-ink-3 disabled:opacity-30">
        <IconChevron dir="right" size={18} />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- summary

const SEG_SHADES = ['bg-ink', 'bg-ink-2', 'bg-ink-3', 'bg-line-strong', 'bg-line-strong']

function SummaryCard({ day, isToday }: { day: DayData; isToday: boolean }) {
  const goals = useGoals()
  const s = day.summary
  const [open, setOpen] = useState(false)
  const intake = s.diet_total.calories
  const target = s.target_calories
  const over = target != null && intake > target
  const scale = Math.max(target ?? 0, intake, 1)

  const meals = useMemo(() => {
    const by = new Map<string, number>()
    for (const r of day.diet) by.set(r.meal_type ?? '其他', (by.get(r.meal_type ?? '其他') ?? 0) + (r.calories ?? 0))
    return [...by.entries()].sort((a, b) => mealOrder(a[0]) - mealOrder(b[0]))
  }, [day.diet])

  const label = target == null ? '今天吃了' : over ? '超出目标' : isToday ? '今天还能吃' : '离目标还差'
  const hero = target == null ? intake : Math.abs(s.remaining ?? 0)
  const burn = s.today_burn ?? s.tdee_measured ?? s.tdee

  return (
    <Card className="p-5">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className={cx('text-[14px] font-medium', over ? 'text-bad' : 'text-ink-2')}>{label}</p>
          <p className="mt-1 flex items-baseline gap-1.5 leading-none">
            <Rolling value={Math.round(hero)} className={cx('num-tight text-[68px]', over && 'text-bad')} />
            <span className="num text-[15px] text-ink-3">kcal</span>
          </p>
        </div>
        {target != null && (
          <div className="pb-1.5 text-right text-[12px] leading-relaxed text-ink-3">
            目标 <b className="num text-[16px] text-ink">{fmt(target)}</b>
            <br />
            已吃 <span className="num text-ink-2">{fmt(intake)}</span>
          </div>
        )}
      </div>

      {/* Budget bar: one segment per meal, the line is the target, stripes are what went over */}
      <div className="relative mt-5">
        <div className="flex h-[18px] overflow-hidden rounded-[6px] bg-sunken">
          {meals.map(([meal, kcal], i) => (
            <motion.span
              key={meal}
              className={cx('h-full border-r-2 border-surface last:border-r-0', SEG_SHADES[i])}
              initial={{ width: 0 }}
              animate={{ width: `${(kcal / scale) * 100}%` }}
              transition={{ duration: 0.7, delay: i * 0.08, ease: [0.2, 0.7, 0.2, 1] }}
              title={`${meal} ${fmt(kcal)} kcal`}
            />
          ))}
        </div>
        {over && target != null && (
          <span
            className="absolute inset-y-0 rounded-r-[6px] bg-[repeating-linear-gradient(-45deg,var(--ink)_0_5px,transparent_5px_10px)] opacity-60"
            style={{ left: `${(target / scale) * 100}%`, right: 0 }}
          />
        )}
        {target != null && <span className="absolute -bottom-1.5 -top-1.5 w-[3px] -translate-x-1/2 rounded bg-ink" style={{ left: `${(target / scale) * 100}%` }} />}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
        {meals.length === 0 && <li className="text-ink-3">还没记饮食</li>}
        {meals.map(([meal, kcal], i) => (
          <li key={meal} className="flex items-center gap-1.5">
            <i className={cx('h-2 w-2 rounded-[2px]', SEG_SHADES[i])} />
            {meal} <b className="num text-ink">{fmt(kcal)}</b>
          </li>
        ))}
      </ul>

      <div className="mt-5 grid grid-cols-3 gap-2">
        <Macro label="蛋白质" value={s.diet_total.protein} goal={goals.protein_g} tone="protein" />
        <Macro label="脂肪" value={s.diet_total.fat} goal={goals.fat_g} tone="fat" />
        <Macro label="碳水" value={s.diet_total.carbs} goal={goals.carbs_g} tone="carbs" />
      </div>

      {s.deficit != null && day.diet.length > 0 && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-4 flex w-full items-center gap-2 border-t border-line pt-3 text-left text-[13px] text-ink-2">
          <span>
            {isToday ? '到目前' : ''}
            {s.deficit >= 0 ? '热量缺口' : '热量盈余'} <b className="num text-ink">{fmt(Math.abs(s.deficit))}</b> kcal
          </span>
          {/* The band judges a whole day; today is not over yet */}
          {s.deficit_band && !isToday && (
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', { danger: 'bg-bad/12 text-bad', warn: 'bg-warn/12 text-warn', ok: 'bg-good/12 text-good', neutral: 'bg-sunken text-ink-2' }[s.deficit_band.tone])}>
              {s.deficit_band.label}
            </span>
          )}
          <span className="ml-auto text-ink-3">
            <IconChevron dir={open ? 'up' : 'down'} size={16} />
          </span>
        </button>
      )}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="grid gap-2 pt-3 text-[13px] leading-relaxed text-ink-2">
              <p>{isToday ? '今天还没结束，缺口会随着吃饭变小；分档要等一天结束再看。' : s.deficit_band?.desc}</p>
              <p className="text-ink-3">
                消耗按{s.today_burn ? (s.today_burn_estimated ? '手表静息消耗加今天的步数估算' : '这天手表的完整读数') : s.tdee_measured ? `手表 ${s.tdee_measured_date} 的读数` : '公式'}：
                <span className="num"> {fmt(burn)} </span>kcal。
                {s.tdee_measured != null && goals.daily_calories != null && goals.tdee != null && (
                  <>
                    目标 = 手表 {s.tdee_measured_date?.slice(5)} 实测 <span className="num">{fmt(s.tdee_measured)}</span> + 计划盈余{' '}
                    <span className="num">{fmt(goals.daily_calories - goals.tdee)}</span>。
                  </>
                )}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  )
}

function Macro({ label, value, goal, tone }: { label: string; value: number; goal?: number | null; tone: 'protein' | 'fat' | 'carbs' }) {
  const pct = goal ? Math.min(value / goal, 1) : 0
  const over = goal ? Math.round(value - goal) : 0
  const tint = { protein: 'bg-[var(--tint-protein)]', fat: 'bg-[var(--tint-fat)]', carbs: 'bg-[var(--tint-carbs)]' }[tone]
  const bar = { protein: 'bg-protein', fat: 'bg-fat', carbs: 'bg-carbs' }[tone]
  return (
    <div className={cx('rounded-[14px] px-3 py-2.5', tint)}>
      <p className="text-[12px] text-ink-2">{label}</p>
      <p className="mt-0.5 leading-none">
        <span className="num text-[20px] font-semibold">{fmt(value)}</span>
        {goal != null && <span className="num text-[12px] text-ink-3"> /{fmt(goal)}g</span>}
      </p>
      <div className="mt-2 h-[4px] overflow-hidden rounded-full bg-raised/70">
        <motion.div className={cx('h-full rounded-full', bar)} initial={{ width: 0 }} animate={{ width: `${pct * 100}%` }} transition={{ duration: 0.8, delay: 0.2 }} />
      </div>
      {over > 0 && <p className="mt-1 text-[11px] text-warn">超 {over} g</p>}
    </div>
  )
}

// ---------------------------------------------------------------- pending photos

function PendingPhotos() {
  const open = useOpenPhotos()
  if (!open?.length) return null
  const queued = open.filter((p) => p.status === 'queued').length
  return (
    <button type="button" onClick={() => go('review')} className="flex w-full items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 text-left">
      <div className="flex -space-x-3">
        {open.slice(0, 3).map((p) => (
          <PhotoImg key={p.uid} uid={p.uid} className="h-11 w-11 rounded-xl border-2 border-surface" />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold">{open.length} 张照片等你核对</p>
        <p className="text-[12px] text-ink-3">{queued ? `${queued} 张还没传到电脑，电脑在线后自动识别` : '已经识别好了，看一眼就能记下'}</p>
      </div>
      <IconChevron size={18} className="text-ink-3" />
    </button>
  )
}

// ---------------------------------------------------------------- timeline

interface MealGroup {
  meal: string
  time: string
  rows: DietRow[]
  photos: string[]
  kcal: number
}

function rowTime(r: DietRow, photos: Map<string, PhotoRow>) {
  const p = r.photo_uid ? photos.get(r.photo_uid) : undefined
  return p?.taken_at ? clock(p.taken_at) : (r.created_at ?? '').slice(11, 16)
}

function Timeline({ day, onEdit, onAdd }: { day: DayData; onEdit: (r: DietRow) => void; onAdd: () => void }) {
  const groups = useMemo<MealGroup[]>(() => {
    const photos = new Map(day.photos.map((p) => [p.uid, p]))
    const by = new Map<string, MealGroup>()
    for (const r of day.diet) {
      const meal = r.meal_type ?? '其他'
      const g = by.get(meal) ?? { meal, time: '', rows: [], photos: [], kcal: 0 }
      g.rows.push(r)
      g.kcal += r.calories ?? 0
      const t = rowTime(r, photos)
      if (t && (!g.time || t < g.time)) g.time = t
      if (r.photo_uid && !g.photos.includes(r.photo_uid)) g.photos.push(r.photo_uid)
      by.set(meal, g)
    }
    return [...by.values()].sort((a, b) => mealOrder(a.meal) - mealOrder(b.meal))
  }, [day])

  if (!groups.length)
    return (
      <Card>
        <Empty title="这天还没记饮食">
          <button type="button" onClick={onAdd} className="font-semibold text-ink underline underline-offset-4">
            从相册挑照片，或者打字记一餐
          </button>
        </Empty>
      </Card>
    )

  return (
    <ol className="grid gap-3">
      {groups.map((g, gi) => (
        <motion.li key={g.meal} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * gi }} className="flex gap-3">
          <div className="w-10 shrink-0 pt-3 text-right">
            <p className="num text-[12px] text-ink-3">{g.time}</p>
          </div>
          <Card className="min-w-0 flex-1 overflow-hidden">
            {g.photos.length > 0 && (
              <div className="no-scrollbar flex h-[124px] gap-0.5 overflow-x-auto">
                {g.photos.map((uid) => (
                  <PhotoImg key={uid} uid={uid} alt={`${g.meal}的照片`} className={cx('h-full shrink-0', g.photos.length === 1 ? 'w-full' : 'w-[72%]')} />
                ))}
              </div>
            )}
            <div className="flex items-baseline justify-between px-4 pb-1 pt-3">
              <span className="text-[13px] font-semibold text-ink-2">{g.meal}</span>
              <span className="num text-[13px] text-ink-3">{fmt(g.kcal)} kcal</span>
            </div>
            <ul>
              {g.rows.map((r) => (
                <li key={r.uid}>
                  <button type="button" onClick={() => onEdit(r)} className="flex w-full items-center gap-3 border-t border-line px-4 py-3 text-left first:border-t-0">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] leading-snug">{r.food_name}</span>
                      {r.amount && <span className="block truncate text-[12px] text-ink-3">{r.amount}</span>}
                    </span>
                    <span className="num text-[16px] font-semibold">{fmt(r.calories)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </motion.li>
      ))}
    </ol>
  )
}

// ---------------------------------------------------------------- training and body

function Extras({ day, onWorkout, onBody }: { day: DayData; onWorkout: (w: WorkoutRow | null) => void; onBody: () => void }) {
  const b = day.summary.body
  const weight = day.body.find((r) => r.weight != null)?.weight
  const facts: [string, string, string?][] = []
  if (weight != null) facts.push(['体重', fmt(weight, 1), 'kg'])
  if (b?.steps) facts.push(['步数', fmt(b.steps)])
  if (b?.sleep_hours) facts.push(['睡眠', fmt(b.sleep_hours, 1), 'h'])
  if (b?.resting_hr) facts.push(['静息心率', fmt(b.resting_hr), 'bpm'])
  if (day.summary.today_burn) facts.push([day.summary.today_burn_estimated ? '消耗（估）' : '消耗', fmt(day.summary.today_burn), 'kcal'])

  return (
    <Card className="p-4">
      {facts.length > 0 && (
        <dl className="mb-3 grid grid-cols-3 gap-y-3">
          {facts.map(([k, v, u]) => (
            <div key={k}>
              <dt className="text-[12px] text-ink-3">{k}</dt>
              <dd className="mt-0.5">
                <span className="num text-[18px] font-semibold">{v}</span>
                {u && <span className="num text-[11px] text-ink-3"> {u}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {day.workout.length > 0 && (
        <ul className="mb-3 grid gap-1">
          {day.workout.map((w) => (
            <li key={w.uid}>
              <button type="button" onClick={() => onWorkout(w)} className="flex w-full items-center gap-3 rounded-xl bg-sunken px-3 py-2.5 text-left">
                <IconDumbbell size={18} className="text-ink-2" />
                <span className="flex-1 text-[14px]">{w.category}</span>
                <span className="num text-[13px] text-ink-2">
                  {w.duration_min ? `${fmt(w.duration_min)} min` : ''} {w.calories ? `· ${fmt(w.calories)} kcal` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => onWorkout(null)} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-line-strong text-[14px]">
          <IconDumbbell size={18} />
          记训练
        </button>
        <button type="button" onClick={onBody} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-line-strong text-[14px]">
          <IconScale size={18} />
          记体重
        </button>
      </div>
    </Card>
  )
}

