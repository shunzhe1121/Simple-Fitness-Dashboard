import { describe, expect, it } from 'vitest'
import { formatAmount, parsePortion, perUnitLabel, qtyFromQuery, scaleNutrition } from './portion'

describe('portion', () => {
  it.each([
    ['3个', 3, '个', null],
    ['三份', 3, '份', null],
    ['两碗', 2, '碗', null],
    ['半碗', 0.5, '碗', null],
    ['一个半', 1.5, '个', null],
    ['140g（2个）', 2, '个', 70],
    ['1根', 1, '根', null],
    ['十二个', 12, '个', null],
    ['熟面 240g', 240, 'g', null],
    ['250ml', 250, 'ml', null],
    ['100g ×2', 2, '份', 100],
    ['面 240g，牛肉 40g，豌豆 30g', 1, '份', null],
    ['', 1, '份', null],
    [null, 1, '份', null],
  ])('reads %s', (amount, qty, unit, g) => {
    const p = parsePortion(amount)
    expect(p.qty).toBe(qty)
    expect(p.unit).toBe(unit)
    expect(p.gramsPerUnit).toBe(g)
  })

  it('formats the amount back', () => {
    expect(formatAmount(parsePortion('3个'), 5)).toBe('5个')
    expect(formatAmount(parsePortion('熟面 240g'), 300)).toBe('熟面 300g')
    expect(formatAmount(parsePortion('面 240g，牛肉 40g'), 2)).toBe('面 240g，牛肉 40g ×2')
    expect(formatAmount(parsePortion('面 240g，牛肉 40g'), 1)).toBe('面 240g，牛肉 40g')
    expect(formatAmount(parsePortion('140g（2个）'), 1)).toBe('1个（约70g）')
  })

  it('scales nutrition and labels one unit', () => {
    const p = parsePortion('3个')
    expect(scaleNutrition({ calories: 150, protein: 9, fat: 6, carbs: 18 }, 3, 1)).toEqual({ calories: 50, protein: 3, fat: 2, carbs: 6 })
    expect(perUnitLabel(p, 150)).toBe('1个 50 kcal')
    expect(perUnitLabel(parsePortion('150g'), 174)).toBe('100g 116 kcal')
  })

  it('reads how many a query asks for', () => {
    expect(qtyFromQuery(parsePortion('3个'), '水饺 5个')).toBe(5)
    expect(qtyFromQuery(parsePortion('3个'), '水饺 八个')).toBe(8)
    expect(qtyFromQuery(parsePortion('150g'), '米饭 200g')).toBe(200)
    expect(qtyFromQuery(parsePortion('140g（2个）'), '包子 210g')).toBe(3)
    expect(qtyFromQuery(parsePortion('3个'), '水饺')).toBeNull()
  })
})
