// Portions: every food has a smallest unit (1 个, 1 份, 1 g…) so a person picks how many, and the
// calories and macros follow. The unit is read from the amount text already stored with each
// record ("3个", "140g（2个）", "熟面 240g", "两碗"), so the whole history gets units with no
// change to the data.

export interface Portion {
  /** How many units the amount describes. */
  qty: number
  /** 个 / 份 / 碗 / g / ml … */
  unit: string
  /** Stepper increment: 1 for counted things, 10 for grams. */
  step: number
  /** Grams in one unit, when the amount says both (140g（2个）→ 70). */
  gramsPerUnit: number | null
  /** Text kept in front of the number ("熟面 240g" → "熟面"); for 份 of a mixed dish, the whole original text. */
  label: string | null
}

export interface Nutrition {
  calories?: number | null
  protein?: number | null
  fat?: number | null
  carbs?: number | null
}

const COUNT_UNITS = '个|只|颗|枚|片|块|根|条|串|张|份|碗|杯|盒|瓶|袋|包|勺|盘|罐|听|支|粒|笼|屉|节|卷|对|套|碟|小碗|大碗|小杯|大杯'
const CN: Record<string, number> = { 零: 0, 一: 1, 两: 2, 俩: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5 }
const NUM = '\\d+(?:\\.\\d+)?|[一二两俩三四五六七八九十半]+'

/** "3" / "两" / "十二" / "半" / "一个半" handled by the caller. */
export function readNumber(s: string): number | null {
  if (/^\d/.test(s)) return Number(s)
  if (s === '半') return 0.5
  if (s.includes('十')) {
    const [a, b] = s.split('十')
    return (a ? (CN[a] ?? 1) : 1) * 10 + (b ? (CN[b] ?? 0) : 0)
  }
  return s.length === 1 && s in CN ? CN[s] : null
}

const GRAM_RE = /(\d+(?:\.\d+)?)\s*(g|克|ml|毫升)(?![a-z])/gi
const COUNT_RE = new RegExp(`(${NUM})\\s*(${COUNT_UNITS})(半)?`)
const TIMES_RE = /[x×*]\s*(\d+(?:\.\d+)?)/i

const unitOf = (u: string) => (/^(g|克)$/i.test(u) ? 'g' : 'ml')

export function parsePortion(amount?: string | null): Portion {
  const text = (amount ?? '').trim()
  const grams = [...text.matchAll(GRAM_RE)]
  const times = text.match(TIMES_RE)
  const mult = times ? Number(times[1]) || 1 : 1
  const count = text.match(COUNT_RE)

  if (count) {
    const n = readNumber(count[1])
    if (n) {
      const qty = (n + (count[3] ? 0.5 : 0)) * mult
      const g = grams.length === 1 ? Number(grams[0][1]) * mult : null
      return { qty, unit: count[2], step: 1, gramsPerUnit: g ? g / qty : null, label: null }
    }
  }
  if (grams.length === 1) {
    const g = Number(grams[0][1])
    const label = text.slice(0, grams[0].index).replace(/[（(，,、:：\s]+$/, '').trim() || null
    if (mult > 1) return { qty: mult, unit: '份', step: 1, gramsPerUnit: g, label }
    if (g > 0) return { qty: g, unit: unitOf(grams[0][2]), step: g >= 50 ? 10 : 1, gramsPerUnit: null, label }
  }
  // A mixed dish ("面 240g，牛肉 40g…"), "一份" without a number, or nothing at all: the unit is 1 份
  const base = text.replace(TIMES_RE, '').trim()
  return { qty: mult, unit: '份', step: 1, gramsPerUnit: null, label: base || null }
}

const r1 = (x: number) => Math.round(x * 10) / 10
const fmtQty = (q: number) => String(r1(q))

/** Amount text for `qty` units of portion `p`. */
export function formatAmount(p: Portion, qty: number): string {
  if (p.unit === 'g' || p.unit === 'ml') return `${p.label ? p.label + ' ' : ''}${fmtQty(qty)}${p.unit}`
  if (p.unit === '份' && p.label) return qty === 1 ? p.label : `${p.label} ×${fmtQty(qty)}`
  const g = p.gramsPerUnit ? `（约${Math.round(p.gramsPerUnit * qty)}g）` : ''
  return `${fmtQty(qty)}${p.unit}${g}`
}

/** Nutrition for `qty` units, given the nutrition of the amount the portion was read from. */
export function scaleNutrition<T extends Nutrition>(values: T, from: number, to: number): Nutrition {
  const f = from > 0 ? to / from : 1
  const s = (v?: number | null) => (v == null ? null : r1(v * f))
  return { calories: values.calories == null ? null : Math.round(values.calories * f), protein: s(values.protein), fat: s(values.fat), carbs: s(values.carbs) }
}

/** "1个 45 kcal" — what one unit is worth, for the picker. */
export function perUnitLabel(p: Portion, calories?: number | null): string {
  const one = p.unit === 'g' || p.unit === 'ml' ? 100 : 1
  const label = p.unit === 'g' || p.unit === 'ml' ? `${one}${p.unit}` : `1${p.unit}`
  if (calories == null || !p.qty) return label
  return `${label} ${Math.round((calories * one) / p.qty)} kcal`
}

/** The number of units a typed query asks for, in this portion's unit (null when it says nothing usable). */
export function qtyFromQuery(p: Portion, text: string): number | null {
  const count = text.match(COUNT_RE)
  if (count && count[2] === p.unit) {
    const n = readNumber(count[1])
    if (n) return n + (count[3] ? 0.5 : 0)
  }
  const g = text.match(/(\d+(?:\.\d+)?)\s*(g|克|ml|毫升)/i)
  if (g) {
    const want = Number(g[1])
    if (p.unit === 'g' || p.unit === 'ml') return want
    if (p.gramsPerUnit) return r1(want / p.gramsPerUnit)
  }
  const times = text.match(TIMES_RE)
  if (times) return Number(times[1]) * (p.unit === 'g' || p.unit === 'ml' ? p.qty : 1)
  if (count) {
    // "3个" against a 份 food: read the number as how many
    const n = readNumber(count[1])
    if (n && p.unit !== 'g' && p.unit !== 'ml') return n
  }
  return null
}
