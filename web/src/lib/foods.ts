// Personal food library: what you have eaten before is the best dictionary for what you eat now.
// Typing "牛肉面" or "鸡胸肉 150g" matches it offline, no API call. Unmatched text goes to the PC parser.

import type { DietDraft, DietRow } from './types'

export interface FoodEntry {
  name: string
  amount: string | null
  calories: number | null
  protein: number | null
  fat: number | null
  carbs: number | null
  times: number
  lastDate: string
}

const norm = (s: string) => s.replace(/[\s（）()【】\[\]，,。、·]/g, '').toLowerCase()

export function buildLibrary(rows: DietRow[]): FoodEntry[] {
  const byName = new Map<string, FoodEntry>()
  for (const r of rows) {
    if (r.deleted_at || !r.food_name || r.calories == null) continue
    const key = norm(r.food_name)
    const prev = byName.get(key)
    const entry: FoodEntry = {
      name: r.food_name,
      amount: r.amount ?? null,
      calories: r.calories ?? null,
      protein: r.protein ?? null,
      fat: r.fat ?? null,
      carbs: r.carbs ?? null,
      times: (prev?.times ?? 0) + 1,
      lastDate: r.date,
    }
    // keep the latest values, count every time
    byName.set(key, prev && prev.lastDate > r.date ? { ...prev, times: entry.times } : entry)
  }
  return [...byName.values()]
}

/** Grams in an amount like '150g', '熟面 240g', '一份 350g'. */
function grams(text?: string | null): number | null {
  const m = text?.match(/(\d+(?:\.\d+)?)\s*(?:g|克)/i)
  return m ? Number(m[1]) : null
}

function count(text: string): number | null {
  const m = text.match(/(?:[x×*]\s*(\d+(?:\.\d+)?))|(?:(\d+(?:\.\d+)?)\s*(?:个|份|碗|杯|片|根|只|块|盒|瓶))/)
  return m ? Number(m[1] ?? m[2]) : null
}

function score(query: string, name: string): number {
  const q = norm(query)
  const n = norm(name)
  if (!q) return 0
  if (q === n) return 100
  if (n.startsWith(q)) return 80 - (n.length - q.length)
  if (n.includes(q)) return 60 - (n.length - q.length)
  if (q.includes(n)) return 50
  // characters in common, for small typos and reordered words
  const common = [...new Set(q)].filter((c) => n.includes(c)).length
  return common >= Math.min(2, q.length) ? (common / Math.max(q.length, n.length)) * 40 : 0
}

/** Name part of the query: everything except the amount. */
export function queryName(text: string): string {
  return text
    .replace(/(\d+(?:\.\d+)?)\s*(?:g|克|个|份|碗|杯|片|根|只|块|盒|瓶)/gi, '')
    .replace(/[x×*]\s*\d+(?:\.\d+)?/g, '')
    .trim()
}

export function search(library: FoodEntry[], text: string, limit = 6): FoodEntry[] {
  const name = queryName(text)
  return library
    .map((e) => ({ e, s: score(name, e.name) + Math.min(e.times, 10) }))
    .filter((x) => x.s > 12)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.e)
}

/** A draft from a library entry, scaled by the grams or count typed in the query. */
export function draftFrom(entry: FoodEntry, text: string, date: string, meal: string | null): DietDraft {
  const wantG = grams(text)
  const haveG = grams(entry.amount)
  const n = count(text)
  let factor = 1
  let amount = entry.amount
  if (wantG && haveG) {
    factor = wantG / haveG
    amount = `${wantG}g`
  } else if (n) {
    factor = n
    amount = entry.amount ? `${entry.amount} ×${n}` : `×${n}`
  }
  const scale = (v: number | null) => (v == null ? null : Math.round(v * factor * 10) / 10)
  return {
    date,
    meal_type: meal,
    food_name: entry.name,
    amount,
    calories: entry.calories == null ? null : Math.round(entry.calories * factor),
    protein: scale(entry.protein),
    fat: scale(entry.fat),
    carbs: scale(entry.carbs),
    source: 'library',
  }
}
