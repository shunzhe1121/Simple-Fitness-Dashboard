// Personal food library: what you have eaten before is the best dictionary for what you eat now.
// Typing "牛肉面" or "鸡胸肉 150g" matches it offline, no API call. Unmatched text goes to the PC parser.

import { formatAmount, parsePortion, qtyFromQuery, scaleNutrition } from './portion'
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
    // keep the latest values, count every time; but an amount that splits into units (3个, 150g)
    // beats one that does not (a mixed dish written out), so the entry can be picked by count
    const splits = (e: FoodEntry) => parsePortion(e.amount).unit !== '份' || !e.amount
    const keepPrev = prev && (prev.lastDate > r.date ? !(splits(entry) && !splits(prev)) : splits(prev) && !splits(entry))
    byName.set(key, keepPrev ? { ...prev, times: entry.times, lastDate: prev.lastDate > r.date ? prev.lastDate : r.date } : { ...entry, lastDate: prev && prev.lastDate > r.date ? prev.lastDate : r.date })
  }
  return [...byName.values()]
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

/** A draft from a library entry: the number of units comes from the query ("水饺 5个", "鸡胸肉 150g", "×2"),
 *  otherwise it is what was eaten last time. The draft carries the unit so the amount can be changed later. */
export function draftFrom(entry: FoodEntry, text: string, date: string, meal: string | null): DietDraft {
  const p = parsePortion(entry.amount)
  const qty = qtyFromQuery(p, text) ?? p.qty
  return {
    date,
    meal_type: meal,
    food_name: entry.name,
    amount: formatAmount(p, qty),
    ...scaleNutrition(entry, p.qty, qty),
    source: 'library',
  }
}
