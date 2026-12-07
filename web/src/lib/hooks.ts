// Live views over the local store. Components re-render when the underlying rows change.
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useSyncExternalStore } from 'react'
import { addDays, todayStr } from './dates'
import { alive, db } from './db'
import { buildLibrary } from './foods'
import { rules } from './rules'
import { daySummary, type DaySummary } from './summary'
import { syncStore } from './sync'
import type { BodyRow, DietRow, GoalsRow, PhotoRow, ProfileRow, WorkoutRow } from './types'

export function useSync() {
  return useSyncExternalStore(syncStore.subscribe, syncStore.get)
}

export function useGoals(): Partial<GoalsRow> {
  return (useLiveQuery(() => db.settings.get('goals'), []) as GoalsRow | undefined) ?? {}
}

export function useProfile(): Partial<ProfileRow> {
  return (useLiveQuery(() => db.settings.get('profile'), []) as ProfileRow | undefined) ?? {}
}

export interface DayData {
  diet: DietRow[]
  workout: WorkoutRow[]
  body: BodyRow[]
  photos: PhotoRow[]
  summary: DaySummary
}

/** Everything the Today screen needs for one date. */
export function useDay(date: string): DayData | undefined {
  const goals = useGoals()
  const raw = useLiveQuery(async () => {
    const from = addDays(date, -(rules.measured_burn_window_days + 1))
    const [diet, workout, body, photos] = await Promise.all([
      db.diet.where('date').equals(date).toArray(),
      db.workout.where('date').equals(date).toArray(),
      db.body.where('date').between(from, date, true, true).toArray(),
      db.photos.where('date').equals(date).toArray(),
    ])
    return { diet: alive(diet), workout: alive(workout), body: alive(body), photos: alive(photos) }
  }, [date])
  return useMemo(() => {
    if (!raw) return undefined
    const summary = daySummary({ date, today: todayStr(), goals, ...raw })
    return { ...raw, body: raw.body.filter((b) => b.date === date), summary }
  }, [raw, goals, date])
}

export interface DayBar {
  date: string
  /** Whether any food was logged; unlogged days are left out of averages. */
  logged: boolean
  intake: number
  target: number | null
  protein: number
  fat: number
  carbs: number
  deficit: number | null
  weight: number | null
  workout_min: number
}

/** One summary per day in [from, to], for the week strip and the trends screen. */
export function useRange(from: string, to: string): DayBar[] | undefined {
  const goals = useGoals()
  const raw = useLiveQuery(async () => {
    const [diet, workout, body] = await Promise.all([
      db.diet.where('date').between(from, to, true, true).toArray(),
      db.workout.where('date').between(from, to, true, true).toArray(),
      db.body.where('date').between(addDays(from, -(rules.measured_burn_window_days + 1)), to, true, true).toArray(),
    ])
    return { diet: alive(diet), workout: alive(workout), body: alive(body) }
  }, [from, to])
  return useMemo(() => {
    if (!raw) return undefined
    const today = todayStr()
    const out: DayBar[] = []
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const diet = raw.diet.filter((r) => r.date === d)
      const s = daySummary({ date: d, today, goals, diet, workout: raw.workout.filter((r) => r.date === d), body: raw.body })
      const weight = raw.body.filter((r) => r.date === d && r.weight != null).sort((a, b) => ((a.created_at ?? '') < (b.created_at ?? '') ? 1 : -1))[0]?.weight ?? null
      out.push({
        date: d,
        logged: diet.length > 0,
        intake: s.diet_total.calories,
        target: s.target_calories,
        protein: s.diet_total.protein,
        fat: s.diet_total.fat,
        carbs: s.diet_total.carbs,
        deficit: diet.length ? s.deficit : null,
        weight,
        workout_min: s.workout_total.duration_min,
      })
    }
    return out
  }, [raw, goals, from, to])
}

export function useLibrary() {
  const rows = useLiveQuery(() => db.diet.toArray(), [])
  return useMemo(() => buildLibrary(rows ?? []), [rows])
}

/** Photos that still need recognising or confirming, oldest first. */
export function useOpenPhotos(): PhotoRow[] | undefined {
  return useLiveQuery(async () => {
    const rows = await db.photos.where('status').anyOf('queued', 'pending', 'analyzed', 'failed').toArray()
    return alive(rows).sort((a, b) => ((a.taken_at ?? a.date) < (b.taken_at ?? b.date) ? -1 : 1))
  }, [])
}
