// Reading and writing records in the local store, for the assistant and the daily report.
// Port of the parts of app/repository.py they use.

import { addDays, todayStr } from './dates'
import { alive, db, save } from './db'
import { mealOrder } from './rules'
import { daySummary, round1 } from './summary'
import type { BodyRow, DietRow, GoalsRow, ProfileRow, RecordKind, WorkoutRow } from './types'

export const KIND_LABEL: Record<RecordKind, string> = { diet: '饮食', workout: '训练', body: '身体' }
export type AnyRow = DietRow | WorkoutRow | BodyRow

/** 今天 / 昨天 / 前天 / 大前天 / YYYY-MM-DD / M-D / M月D日 → 'YYYY-MM-DD'; null when unreadable. */
export function resolveDate(input?: string | null, today = todayStr()): string | null {
  const t = String(input ?? '').trim()
  if (!t || t === '今天' || t === 'today') return today
  const rel: Record<string, number> = { 昨天: -1, yesterday: -1, 前天: -2, 大前天: -3, 明天: 1 }
  if (t in rel) return addDays(today, rel[t])
  let m = t.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = t.match(/^(\d{1,2})[-/.月](\d{1,2})日?$/)
  if (m) {
    const d = `${today.slice(0, 4)}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
    return d > today ? `${Number(today.slice(0, 4)) - 1}${d.slice(4)}` : d
  }
  return null
}

export async function getProfile(): Promise<Partial<ProfileRow>> {
  return ((await db.settings.get('profile')) as ProfileRow | undefined) ?? {}
}

export async function getGoals(): Promise<Partial<GoalsRow>> {
  return ((await db.settings.get('goals')) as GoalsRow | undefined) ?? {}
}

export async function latestWeight(): Promise<number | null> {
  const rows = alive(await db.body.orderBy('date').reverse().limit(60).toArray())
  const hit = rows.filter((r) => r.weight != null).sort((a, b) => (a.date === b.date ? ((a.created_at ?? '') < (b.created_at ?? '') ? 1 : -1) : a.date < b.date ? 1 : -1))[0]
  return hit?.weight ?? null
}

export async function listRecords(kind: RecordKind, q: { date?: string | null; from?: string | null; to?: string | null; limit?: number } = {}): Promise<AnyRow[]> {
  const table = db.table(kind)
  let rows: AnyRow[]
  if (q.date) rows = await table.where('date').equals(q.date).toArray()
  else if (q.from || q.to) rows = await table.where('date').between(q.from ?? '0000', q.to ?? '9999', true, true).toArray()
  else rows = await table.orderBy('date').reverse().limit(200).toArray()
  rows = alive(rows).sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : kind === 'diet' ? mealOrder((a as DietRow).meal_type) - mealOrder((b as DietRow).meal_type) : 0))
  return rows.slice(0, q.limit ?? 50)
}

const n = (v?: number | null, unit = '') => (v == null ? null : `${Number(v.toFixed(1))}${unit}`)

/** One line a person (and the model) can read. */
export function describe(kind: RecordKind, r: AnyRow): string {
  const parts: (string | null)[] = []
  if (kind === 'diet') {
    const d = r as DietRow
    parts.push(d.meal_type ?? null, d.food_name, d.amount ?? null, n(d.calories, ' kcal'), d.protein != null ? `蛋白 ${n(d.protein)}g` : null)
  } else if (kind === 'workout') {
    const w = r as WorkoutRow
    parts.push(w.category, n(w.duration_min, ' 分钟'), n(w.distance_km, ' km'), n(w.calories, ' kcal'))
  } else {
    const b = r as BodyRow
    parts.push(b.weight != null ? `体重 ${n(b.weight)}kg` : null, b.body_fat != null ? `体脂 ${n(b.body_fat)}%` : null, b.waist != null ? `腰围 ${n(b.waist)}cm` : null, b.steps != null ? `步数 ${b.steps}` : null, b.sleep_hours != null ? `睡眠 ${n(b.sleep_hours)}h` : null)
  }
  return `[${r.uid.slice(0, 8)}] ${r.date} ` + parts.filter(Boolean).join('，')
}

/** Find a record by the short id shown by `describe` (or the full uid). */
export async function findByShortId(kind: RecordKind, id: string): Promise<AnyRow | null> {
  const key = String(id).replace(/[[\]\s]/g, '')
  if (!key) return null
  const exact = (await db.table(kind).get(key)) as AnyRow | undefined
  if (exact && !exact.deleted_at) return exact
  const hit = alive((await db.table(kind).toArray()) as AnyRow[]).filter((r) => r.uid.startsWith(key))
  return hit.length === 1 ? hit[0] : null
}

export async function addRecord<T extends AnyRow>(kind: RecordKind, row: Partial<T>): Promise<T> {
  return save<T>(kind, row as T)
}

/** The day's totals and the gap to the goal (same numbers the Today screen shows). */
export async function dayData(date: string) {
  const goals = await getGoals()
  const [diet, workout, body] = await Promise.all([
    listRecords('diet', { date, limit: 200 }),
    listRecords('workout', { date, limit: 200 }),
    db.body.where('date').between(addDays(date, -8), date, true, true).toArray(),
  ])
  const s = daySummary({ date, today: todayStr(), goals, diet: diet as DietRow[], workout: workout as WorkoutRow[], body: alive(body) })
  return { date, goals, diet: diet as DietRow[], workout: workout as WorkoutRow[], summary: s }
}

/** Averages, totals and the weight trend over a date range (port of repository.range_stats, trimmed). */
export async function rangeStats(from: string, to: string) {
  const [diet, workout, body] = (await Promise.all((['diet', 'workout', 'body'] as const).map((k) => listRecords(k, { from, to, limit: 5000 })))) as [DietRow[], WorkoutRow[], BodyRow[]]
  const days: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d)
  const by = <T extends AnyRow>(rows: T[], f: (r: T) => number | null | undefined) => days.map((d) => round1(rows.filter((r) => r.date === d).reduce((s, r) => s + (Number(f(r)) || 0), 0)))
  const cal = by(diet, (r) => r.calories)
  const avg = (xs: number[]) => {
    const pool = xs.filter((x) => x > 0)
    return pool.length ? round1(pool.reduce((a, b) => a + b, 0) / pool.length) : null
  }
  const weight = days.map((d) => {
    const ws = body.filter((b) => b.date === d && b.weight != null)
    return ws.length ? (ws[0].weight as number) : null
  })
  const category: Record<string, number> = {}
  for (const w of workout) category[w.category || '未分类'] = round1((category[w.category || '未分类'] ?? 0) + (Number(w.duration_min) || 0))
  const goals = await getGoals()
  const avgCal = avg(cal)
  const avgProtein = avg(by(diet, (r) => r.protein))
  return {
    date_from: from,
    date_to: to,
    logged_days: cal.filter((c) => c > 0).length,
    averages: { calories: avgCal, protein: avgProtein, fat: avg(by(diet, (r) => r.fat)), carbs: avg(by(diet, (r) => r.carbs)), workout_minutes: avg(by(workout, (r) => r.duration_min)) },
    totals: { workout_days: by(workout, (r) => r.duration_min || 1).filter((x) => x > 0).length, workout_minutes: round1(workout.reduce((s, r) => s + (Number(r.duration_min) || 0), 0)), workout_calories: round1(workout.reduce((s, r) => s + (Number(r.calories) || 0), 0)) },
    goal_gap: {
      calories: goals.daily_calories && avgCal != null ? round1(avgCal - goals.daily_calories) : null,
      protein: goals.protein_g && avgProtein != null ? round1(avgProtein - goals.protein_g) : null,
    },
    category_minutes: category,
    weight_series: days.map((d, i) => (weight[i] != null ? { date: d, weight: weight[i] } : null)).filter(Boolean),
  }
}
