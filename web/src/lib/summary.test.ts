// The app's daily summary must match the server's on the shared contract.
import { describe, expect, it } from 'vitest'
import contract from '../../../shared/contract/summary.json'
import { daySummary, round1 } from './summary'
import type { BodyRow, DietRow, WorkoutRow } from './types'

type Case = (typeof contract.cases)[number]

function rows<T>(list: object[], prefix: string): T[] {
  // created_at increases with position, like ids on the server
  return list.map((r, i) => ({ uid: `${prefix}${i}`, updated_at: '', created_at: `2026-01-01 00:00:${String(i).padStart(2, '0')}`, ...r })) as T[]
}

describe('daily summary contract', () => {
  for (const c of contract.cases as Case[]) {
    it(c.name, () => {
      const s = daySummary({
        date: c.date,
        today: c.today,
        goals: c.goals,
        diet: rows<DietRow>(c.diet, 'd'),
        workout: rows<WorkoutRow>(c.workout, 'w'),
        body: rows<BodyRow>(c.body, 'b'),
      })
      const e = c.expected
      expect(s.target_calories).toBe(e.target_calories)
      expect(s.deficit).toBe(e.deficit)
      expect(s.deficit_band?.level ?? null).toBe(e.deficit_level)
      expect(s.tdee_measured).toBe(e.tdee_measured)
      expect(s.tdee_measured_date).toBe(e.tdee_measured_date)
      expect(s.today_burn).toBe(e.today_burn)
      expect(s.today_burn_estimated).toBe(e.today_burn_estimated)
      for (const k of ['calories', 'protein', 'fat', 'carbs'] as const) expect(s.diet_total[k]).toBeCloseTo(e.diet_total[k], 6)
    })
  }
})

describe('round1 matches Python round(x, 1)', () => {
  it.each([
    [2214.45, 2214.4], [0.25, 0.2], [0.35, 0.3], [0.75, 0.8], [2.675, 2.7], [-0.25, -0.2], [1.05, 1.1], [841, 841],
  ])('%f → %f', (x, want) => expect(round1(x)).toBe(want))
})
