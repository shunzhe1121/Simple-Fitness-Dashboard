// The day's target, burn and deficit — the app's port of repository.daily_summary.
// Both sides are pinned to shared/contract/summary.json (vitest here, pytest on the server).
// When goals.tdee is missing the server can fall back to a formula from the profile; the app
// cannot, and shows no deficit until the goals are set in 我的 → 目标.

import { addDays } from './dates'
import { classifyDeficit, rules, type DeficitBand } from './rules'
import type { BodyRow, DietRow, GoalsRow, WorkoutRow } from './types'

/** Python's round(x, 1): rounds the double's exact decimal value, ties to even. */
export function round1(x: number): number {
  const exact = Math.abs(x).toFixed(30) // long enough to see whether it is exactly ...d5000…
  const [int, frac] = exact.split('.')
  if (/^\d50*$/.test(frac)) {
    const tenths = Number(int) * 10 + Number(frac[0])
    const even = tenths % 2 === 0 ? tenths : tenths + 1
    return (Math.sign(x) * even) / 10
  }
  return Number(x.toFixed(1))
}

export interface DayInput {
  date: string
  today: string
  goals: Partial<GoalsRow>
  diet: DietRow[] // rows of `date`
  workout: WorkoutRow[] // rows of `date`
  body: BodyRow[] // rows from date − window − 1 to date (for the watch reading)
}

export interface MacroTotals {
  calories: number
  protein: number
  fat: number
  carbs: number
}

export interface DaySummary {
  target_calories: number | null
  deficit: number | null
  deficit_band: DeficitBand | null
  tdee: number | null
  tdee_measured: number | null
  tdee_measured_date: string | null
  today_burn: number | null
  today_burn_estimated: boolean
  diet_total: MacroTotals
  workout_total: { duration_min: number; calories: number }
  /** Latest body row of the day (several weigh-ins: the last one). */
  body: BodyRow | null
  remaining: number | null
}

const live = <T extends { deleted_at?: string | null }>(rows: T[]) => rows.filter((r) => !r.deleted_at)

export function totals(rows: DietRow[]): MacroTotals {
  const sum = (k: keyof MacroTotals) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0)
  return { calories: sum('calories'), protein: sum('protein'), fat: sum('fat'), carbs: sum('carbs') }
}

/** Latest finished day's watch reading (today is never finished). Mirrors latest_measured_burn. */
export function latestMeasuredBurn(day: string, today: string, body: BodyRow[]) {
  const upper = day < today ? day : addDays(day, -1)
  const since = addDays(upper, -Math.max(rules.measured_burn_window_days, 1))
  const rows = live(body)
    .filter((r) => r.calories_burned != null && r.date >= since && r.date <= upper)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  for (const r of rows) {
    const burned = Number(r.calories_burned)
    if (!burned || burned < rules.measured_burn_min) continue
    return { date: r.date, calories: burned, is_today: r.date === day }
  }
  return null
}

const newestFirst = (a: BodyRow, b: BodyRow) => ((a.created_at ?? '') < (b.created_at ?? '') ? 1 : -1)

export function daySummary(input: DayInput): DaySummary {
  const { date, today, goals } = input
  const diet = live(input.diet).filter((r) => r.date === date)
  const workout = live(input.workout).filter((r) => r.date === date)
  const dayBody = live(input.body).filter((r) => r.date === date).sort(newestFirst)
  const latestBody = dayBody[0] ?? null

  const dietTotal = totals(diet)
  const workoutTotal = {
    duration_min: workout.reduce((s, r) => s + (Number(r.duration_min) || 0), 0),
    calories: workout.reduce((s, r) => s + (Number(r.calories) || 0), 0),
  }

  const tdee = goals.tdee ?? null
  const measured = latestMeasuredBurn(date, today, input.body)
  const measuredBurn = measured?.calories ?? null
  const measuredToday = Boolean(measured?.is_today)

  const todayFloor = tdee ? round1(tdee - rules.step_kcal * rules.daily_steps_ref) : null
  const steps = latestBody?.steps
  let todayBurn: number | null = null
  if (measuredToday && measuredBurn) todayBurn = measuredBurn
  else if (steps && todayFloor !== null) todayBurn = round1(todayFloor + rules.step_kcal * Number(steps))

  let deficit: number | null = null
  const baseline = todayBurn || measuredBurn || tdee
  if (baseline != null) {
    const net = measuredBurn ? dietTotal.calories : dietTotal.calories - workoutTotal.calories
    deficit = round1(baseline - net)
  }

  let target: number | null = null
  const daily = goals.daily_calories
  if (daily) {
    target = measuredBurn && goals.tdee ? round1(daily + (measuredBurn - goals.tdee)) : round1(daily + workoutTotal.calories)
  }

  return {
    target_calories: target,
    deficit,
    deficit_band: classifyDeficit(deficit),
    tdee,
    tdee_measured: measuredBurn,
    tdee_measured_date: measured?.date ?? null,
    today_burn: todayBurn,
    today_burn_estimated: Boolean(todayBurn && !measuredToday),
    diet_total: dietTotal,
    workout_total: workoutTotal,
    body: latestBody,
    remaining: target === null ? null : Math.round(target - dietTotal.calories),
  }
}
