// The AI daily report, on the phone. Port of app/report.py with the same prompt
// (shared/prompts/daily_report.md). Reports made here are kept on this device.

import template from '../../../shared/prompts/daily_report.md?raw'
import { chatCompletion, getAiSettings, llmConfig, replyText } from './ai'
import { addDays } from './dates'
import { kvGet, kvSet } from './db'
import { dayData, rangeStats } from './records'

export interface LocalReport {
  date: string
  content: string
  model: string | null
  created_at: string
}

const KV = 'local_reports'

export const listLocalReports = () => kvGet<LocalReport[]>(KV, [])

export async function getLocalReport(date: string): Promise<LocalReport | null> {
  return (await listLocalReports()).find((r) => r.date === date) ?? null
}

/** Drop empty values so the prompt stays short (same as report._clean). */
function clean(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clean).filter((x) => !empty(x))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)]).filter(([, x]) => !empty(x)))
  return v
}
const empty = (x: unknown) => x == null || x === '' || (Array.isArray(x) && !x.length) || (typeof x === 'object' && !Array.isArray(x) && !Object.keys(x as object).length)

export async function generateReport(date: string): Promise<LocalReport> {
  const d = await dayData(date)
  const daily = {
    date,
    goals: d.goals,
    summary: { ...d.summary, body: d.summary.body ? { ...d.summary.body, uid: undefined, dirty: undefined, rev: undefined, updated_at: undefined, created_at: undefined } : null },
    diet: d.diet.map((r) => ({ meal_type: r.meal_type, food_name: r.food_name, amount: r.amount, calories: r.calories, protein: r.protein, fat: r.fat, carbs: r.carbs })),
    workout: d.workout.map((r) => ({ category: r.category, duration_min: r.duration_min, calories: r.calories, distance_km: r.distance_km, avg_hr: r.avg_hr })),
  }
  const trend = await rangeStats(addDays(date, -6), date)
  const prompt = template
    .replace('{memory_block}', '')
    .replace('{daily_json}', JSON.stringify(clean(daily)))
    .replace('{trend_json}', JSON.stringify(clean(trend)))
  const res = await chatCompletion('llm', { temperature: 0.5, messages: [{ role: 'user', content: prompt }] }, { readTimeout: 150000 })
  const content = replyText(res.choices?.[0]?.message?.content).trim()
  if (!content) throw new Error('模型没有返回内容，稍后再试')
  const report: LocalReport = { date, content, model: llmConfig((await getAiSettings()).values).model, created_at: new Date().toISOString() }
  const all = (await listLocalReports()).filter((r) => r.date !== date)
  await kvSet(KV, [report, ...all].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 120))
  return report
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Minimal Markdown → HTML, same rules as report.md_to_html (text is escaped first). */
export function mdToHtml(md: string): string {
  let html = esc(md.replace(/\r\n/g, '\n'))
  const rules: [RegExp, string][] = [
    [/^### (.*)$/gm, '<h3>$1</h3>'],
    [/^## (.*)$/gm, '<h2>$1</h2>'],
    [/^# (.*)$/gm, '<h1>$1</h1>'],
    [/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>'],
    [/\*\*(.+?)\*\*/g, '<strong>$1</strong>'],
    [/^[-*] (.*)$/gm, '<li>$1</li>'],
  ]
  for (const [re, rep] of rules) html = html.replace(re, rep)
  html = html.replace(/(<li>.*?<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
  return html
    .split('\n\n')
    .filter((p) => p.trim())
    .map((p) => (/^\s*<(h\d|ul|blockquote)/.test(p) ? p.trim() : `<p>${p.trim()}</p>`))
    .join('\n')
}
