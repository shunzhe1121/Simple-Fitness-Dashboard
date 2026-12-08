// Free text → records, on the device. Port of app/freetext.py: the ### template is read by rules
// first (no tokens); only what the rules cannot read goes to the model, with a short prompt.

import prompt from '../../../shared/prompts/freetext_extract.md?raw'
import { AiError, chatCompletion, replyText } from './ai'
import { parseFoods } from './parse'
import type { DietDraft } from './types'

export interface ParsedWorkout {
  category: string
  duration_min: number | null
  calories: number | null
}
export interface ParsedBody {
  weight: number | null
  body_fat: number | null
  waist: number | null
}
export interface FreeTextResult {
  diet: DietDraft[]
  workout: ParsedWorkout[]
  body: ParsedBody[]
  tier: 'local' | 'llm'
}

const SUMMARY_WHOLE = /^(合计|共计|总计|汇总|小结|小计|全天|一天|一日|总量|总和|total)$/i
const SUMMARY_TAIL = /(合计|共计|总计|汇总|小结|小计)$/i
const SUMMARY_HEAD = /^(合计|共计|总计|汇总|小结|小计)/i
const AMOUNT_HINT = /\d+\s*(g|kg|ml|克|千克|毫升|个|只|片|块|碗|杯|根|颗|勺)/

function isSummary(name?: string | null): boolean {
  if (!name) return false
  const text = name.trim()
  if (SUMMARY_WHOLE.test(text)) return true
  if (SUMMARY_HEAD.test(text) && [...text].length <= 10) return true
  if (!SUMMARY_TAIL.test(text)) return false
  const head = text.replace(SUMMARY_TAIL, '')
  return head.length > 0 && [...head].length <= 8 && !AMOUNT_HINT.test(text)
}

export function num(v: unknown): number | null {
  if (v == null) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const m = String(v).match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : null
}

function str(v: unknown): string | null {
  if (v == null) return null
  const t = String(v).trim()
  return t || null
}

/** The model's JSON reply → records. Null when it is not JSON. Exported for tests. */
export function recordsFromJson(content: string, date: string): Omit<FreeTextResult, 'tier'> | null {
  const text = content.replace(/^```[a-zA-Z]*\s*|\s*```$/gm, '').trim()
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return null
  let data: Record<string, unknown>
  try {
    data = JSON.parse(m[0])
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const list = (k: string) => (Array.isArray(data[k]) ? (data[k] as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [])
  const diet: DietDraft[] = list('diet')
    .map((r) => ({
      date,
      meal_type: str(r.meal_type),
      food_name: str(r.food_name) ?? '',
      amount: str(r.amount),
      calories: num(r.calories),
      protein: num(r.protein),
      fat: num(r.fat),
      carbs: num(r.carbs),
      source: 'llm',
    }))
    .filter((r) => r.food_name && !isSummary(r.food_name))
  const workout = list('workout')
    .map((r) => ({ category: str(r.category) ?? '未分类', duration_min: num(r.duration_min), calories: num(r.calories) }))
    .filter((r) => !isSummary(r.category))
  const body = list('body')
    .map((r) => ({ weight: num(r.weight), body_fat: num(r.body_fat), waist: num(r.waist) }))
    .filter((r) => r.weight != null || r.body_fat != null || r.waist != null)
  return { diet, workout, body }
}

const cache = new Map<string, Omit<FreeTextResult, 'tier'>>()

/** Read free text. A template is read by rules; anything else is sent to the model once (cached per text). */
export async function parseFreeText(text: string, date: string): Promise<FreeTextResult> {
  const cleaned = text.trim()
  const local = parseFoods(cleaned)
  if (local.length) return { diet: local.map((f) => ({ ...f, date, source: 'template' })), workout: [], body: [], tier: 'local' }

  const hit = cache.get(cleaned)
  if (hit) return { ...hit, diet: hit.diet.map((d) => ({ ...d, date })), tier: 'llm' }

  const reply = await chatCompletion('llm', {
    temperature: 0,
    max_tokens: 1024,
    messages: [
      { role: 'system', content: prompt.trim() },
      { role: 'user', content: cleaned },
    ],
  })
  const records = recordsFromJson(replyText(reply.choices?.[0]?.message?.content), date)
  if (!records) throw new AiError('模型返回的不是合法 JSON，换个说法试试')
  if (cache.size > 64) cache.clear()
  cache.set(cleaned, records)
  return { ...records, tier: 'llm' }
}
