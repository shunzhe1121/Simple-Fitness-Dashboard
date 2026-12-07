// History by day: every food, workout and body reading, editable.
import { useLiveQuery } from 'dexie-react-hooks'
import { motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { monthDay, weekday } from '../lib/dates'
import { alive, db, remove, save } from '../lib/db'
import { dateStore, go } from '../lib/router'
import { mealOrder } from '../lib/rules'
import type { BodyRow, DietRow, RecordKind, WorkoutRow } from '../lib/types'
import { IconChevron } from '../ui/icons'
import { Card, Empty, Segmented, fmt, toast } from '../ui/kit'
import { FoodSheet } from './FoodSheet'
import { BodySheet, WorkoutSheet } from './RecordSheets'

const PAGE = 21 // days per page

export function Log() {
  const [kind, setKind] = useState<RecordKind>('diet')
  const [days, setDays] = useState(PAGE)
  const [food, setFood] = useState<DietRow | null>(null)
  const [workout, setWorkout] = useState<WorkoutRow | null>(null)
  const [body, setBody] = useState<BodyRow | null>(null)

  const rows = useLiveQuery(async () => alive(await db.table(kind).toArray()) as (DietRow | WorkoutRow | BodyRow)[], [kind])

  const groups = useMemo(() => {
    const by = new Map<string, (DietRow | WorkoutRow | BodyRow)[]>()
    for (const r of rows ?? []) by.set(r.date, [...(by.get(r.date) ?? []), r])
    return [...by.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [rows])

  const openDay = (d: string) => {
    dateStore.set(d)
    go('today')
  }

  return (
    <div className="safe-top px-4 [--pt-safe:16px] md:px-0 md:[--pt-safe:32px]">
      <header className="flex items-center justify-between pb-4">
        <h1 className="text-[26px] font-bold">记录</h1>
        <Segmented
          label="类型"
          options={[
            { value: 'diet', label: '饮食' },
            { value: 'workout', label: '训练' },
            { value: 'body', label: '身体' },
          ]}
          value={kind}
          onChange={(k) => {
            setKind(k)
            setDays(PAGE)
          }}
        />
      </header>

      {rows && !groups.length && <Empty title="还没有记录" />}

      <div className="grid gap-3">
        {groups.slice(0, days).map(([date, list], i) => (
          <motion.div key={date} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.03 }}>
            <Card className="overflow-hidden">
              <button type="button" onClick={() => openDay(date)} className="flex w-full items-center gap-2 px-4 pb-1 pt-3 text-left">
                <span className="text-[15px] font-bold">{monthDay(date)}</span>
                <span className="text-[13px] text-ink-3">{weekday(date)}</span>
                <span className="num ml-auto text-[13px] text-ink-2">{dayTotal(kind, list)}</span>
                <IconChevron size={16} className="text-ink-3" />
              </button>
              <ul>
                {sortRows(kind, list).map((r) => (
                  <li key={r.uid}>
                    <button
                      type="button"
                      onClick={() => (kind === 'diet' ? setFood(r as DietRow) : kind === 'workout' ? setWorkout(r as WorkoutRow) : setBody(r as BodyRow))}
                      className="flex w-full items-center gap-3 border-t border-line px-4 py-3 text-left first:border-t-0"
                    >
                      {line(kind, r)}
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          </motion.div>
        ))}
      </div>
      {groups.length > days && (
        <button type="button" onClick={() => setDays(days + PAGE)} className="mx-auto mt-4 block h-11 rounded-full px-6 text-[14px] text-ink-2">
          更早的记录
        </button>
      )}

      <FoodSheet
        open={!!food}
        title="编辑这一项"
        initial={food}
        onClose={() => setFood(null)}
        onSave={async (d) => {
          await save<DietRow>('diet', { ...food!, ...d })
          setFood(null)
          toast.ok('已更新')
        }}
        onDelete={async () => {
          await remove('diet', food!.uid)
          setFood(null)
          toast.ok('已删除')
        }}
      />
      <WorkoutSheet open={!!workout} onClose={() => setWorkout(null)} date={workout?.date ?? ''} row={workout} />
      <BodySheet open={!!body} onClose={() => setBody(null)} date={body?.date ?? ''} row={body} />
    </div>
  )
}

function sortRows(kind: RecordKind, list: (DietRow | WorkoutRow | BodyRow)[]) {
  if (kind !== 'diet') return list
  return [...(list as DietRow[])].sort((a, b) => mealOrder(a.meal_type) - mealOrder(b.meal_type))
}

function dayTotal(kind: RecordKind, list: (DietRow | WorkoutRow | BodyRow)[]) {
  if (kind === 'diet') return `${fmt((list as DietRow[]).reduce((s, r) => s + (r.calories ?? 0), 0))} kcal`
  if (kind === 'workout') return `${fmt((list as WorkoutRow[]).reduce((s, r) => s + (r.duration_min ?? 0), 0))} min`
  const w = (list as BodyRow[]).find((r) => r.weight != null)?.weight
  return w != null ? `${fmt(w, 1)} kg` : ''
}

function line(kind: RecordKind, r: DietRow | WorkoutRow | BodyRow) {
  if (kind === 'diet') {
    const d = r as DietRow
    return (
      <>
        <span className="w-9 shrink-0 text-[12px] text-ink-3">{d.meal_type?.replace('餐', '') ?? ''}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] leading-snug">{d.food_name}</span>
          {d.amount && <span className="block truncate text-[12px] text-ink-3">{d.amount}</span>}
        </span>
        <span className="num text-[15px] font-semibold">{fmt(d.calories)}</span>
      </>
    )
  }
  if (kind === 'workout') {
    const w = r as WorkoutRow
    return (
      <>
        <span className="flex-1 text-[15px]">{w.category}</span>
        <span className="num text-[14px] text-ink-2">
          {w.duration_min ? `${fmt(w.duration_min)} min` : ''}
          {w.calories ? ` · ${fmt(w.calories)} kcal` : ''}
        </span>
      </>
    )
  }
  const b = r as BodyRow
  const parts = [
    b.weight != null && `体重 ${fmt(b.weight, 1)} kg`,
    b.waist != null && `腰围 ${fmt(b.waist, 1)}`,
    b.sleep_hours != null && `睡眠 ${fmt(b.sleep_hours, 1)} h`,
    b.steps != null && `${fmt(b.steps)} 步`,
    b.resting_hr != null && `静息 ${fmt(b.resting_hr)}`,
  ].filter(Boolean)
  return (
    <>
      <span className="min-w-0 flex-1 text-[14px] leading-relaxed text-ink-2">{parts.join(' · ') || '—'}</span>
      {b.source === 'garmin' && <span className="shrink-0 rounded-md bg-sunken px-1.5 py-0.5 text-[11px] text-ink-3">手表</span>}
    </>
  )
}
