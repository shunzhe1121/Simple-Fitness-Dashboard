// Business rules shared with the server. The single source is shared/rules.json.
import raw from '../../../shared/rules.json'

export interface DeficitBand {
  level: string
  label: string
  tone: 'danger' | 'warn' | 'ok' | 'neutral'
  min: number | null
  desc: string
}

export const rules = raw as unknown as {
  meal_by_hour: { from: number; to: number; meal: string }[]
  meal_fallback: string
  meals: string[]
  measured_burn_min: number
  measured_burn_window_days: number
  daily_steps_ref: number
  step_kcal: number
  deficit_bands: DeficitBand[]
}

export const MEALS = rules.meals

/** Meal for a local time 'YYYY-MM-DDTHH:MM:SS' (mirrors vision.meal_type_for). */
export function mealTypeFor(takenAt?: string | null): string | null {
  if (!takenAt) return null
  const hour = Number(takenAt.slice(11, 13))
  for (const slot of rules.meal_by_hour) if (slot.from <= hour && hour < slot.to) return slot.meal
  return rules.meal_fallback
}

export function classifyDeficit(deficit: number | null): DeficitBand | null {
  if (deficit === null) return null
  for (const band of rules.deficit_bands) if (band.min === null || deficit >= band.min) return band
  return null
}

export function mealOrder(meal?: string | null): number {
  const i = MEALS.indexOf(meal ?? '')
  return i < 0 ? MEALS.length : i
}
