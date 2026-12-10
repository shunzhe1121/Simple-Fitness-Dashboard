import { describe, expect, it } from 'vitest'
import { buildLibrary, draftFrom, search } from './foods'
import type { DietRow } from './types'

const row = (food_name: string, amount: string, calories: number, date = '2026-11-20', extra: Partial<DietRow> = {}): DietRow => ({
  uid: food_name + date, updated_at: '', date, food_name, amount, calories, protein: 10, fat: 5, carbs: 20, ...extra,
})

const lib = buildLibrary([
  row('清汤牛肉面', '熟面 240g', 530),
  row('鸡胸肉', '100g', 133),
  row('鸡胸肉', '100g', 120, '2026-11-25'),
  row('猪肉包', '140g（2个）', 322),
  row('无糖豆浆', '300ml', 93, '2026-11-10', { deleted_at: '2026-11-11 00:00:00' }),
])

describe('food library', () => {
  it('keeps the latest values and counts repeats', () => {
    const chicken = lib.find((e) => e.name === '鸡胸肉')!
    expect(chicken.calories).toBe(120)
    expect(chicken.times).toBe(2)
    expect(lib.some((e) => e.name === '无糖豆浆')).toBe(false)
  })

  it('finds by part of the name', () => {
    expect(search(lib, '牛肉面')[0].name).toBe('清汤牛肉面')
    expect(search(lib, '鸡胸 150g')[0].name).toBe('鸡胸肉')
    expect(search(lib, '火锅')).toEqual([])
  })

  it('scales by grams or count', () => {
    const chicken = lib.find((e) => e.name === '鸡胸肉')!
    const d = draftFrom(chicken, '鸡胸肉 150g', '2026-12-06', '午餐')
    expect(d.calories).toBe(180)
    expect(d.amount).toBe('150g')
    expect(d.protein).toBe(15)
    const buns = lib.find((e) => e.name === '猪肉包')!
    // 140g（2个）: one bun is the unit, so ×2 and 2个 both mean two buns
    expect(draftFrom(buns, '猪肉包 ×2', '2026-12-06', null).calories).toBe(322)
    const three = draftFrom(buns, '猪肉包 3个', '2026-12-06', null)
    expect(three.calories).toBe(483)
    expect(three.amount).toBe('3个（约210g）')
    // nothing typed: last time's amount
    expect(draftFrom(buns, '猪肉包', '2026-12-06', null).calories).toBe(322)
  })
})
