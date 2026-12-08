// Photo recognition on the device. The phone calls the model itself with its own copy of the API
// settings, so recording a meal needs no PC; the PC page sends the same request through its local
// server, because a browser page may not call the provider directly (CORS).
//
// The settings are kept on every device and synced with the PC (sync.ts → syncAiSettings): the
// later edit wins. The prompt is shared with the server's copy-for-Doubao button.

import { CapacitorHttp } from '@capacitor/core'
import prompt from '../../../shared/prompts/food_photo.md?raw'
import { api, isNative } from './api'
import { kvGet, kvSet, nowUtc } from './db'

export const AI_KEYS = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL', 'VISION_API_KEY', 'VISION_BASE_URL', 'VISION_MODEL'] as const
export type AiKey = (typeof AI_KEYS)[number]
export type AiValues = Record<AiKey, string>

export interface AiSettings {
  values: AiValues
  /** When these settings last changed, on whichever device; '' when never set. */
  updated_at: string
  /** Edited here and not yet sent to the PC. */
  dirty: boolean
}

const EMPTY: AiValues = { LLM_API_KEY: '', LLM_BASE_URL: '', LLM_MODEL: '', VISION_API_KEY: '', VISION_BASE_URL: '', VISION_MODEL: '' }
const KV = 'ai_settings'

let listeners: (() => void)[] = []
export function onAiSettingsChange(fn: () => void) {
  listeners.push(fn)
  return () => {
    listeners = listeners.filter((l) => l !== fn)
  }
}

export async function getAiSettings(): Promise<AiSettings> {
  const s = await kvGet<AiSettings | null>(KV, null)
  return s ? { ...s, values: { ...EMPTY, ...s.values } } : { values: { ...EMPTY }, updated_at: '', dirty: false }
}

/** Save settings; `fromPc` is set when the values come from a sync, otherwise this is a local edit. */
export async function setAiSettings(values: Partial<AiValues>, opts: { fromPc?: { updated_at: string } } = {}) {
  const current = await getAiSettings()
  const next: AiSettings = opts.fromPc
    ? { values: { ...EMPTY, ...values }, updated_at: opts.fromPc.updated_at, dirty: false }
    : { values: { ...current.values, ...values }, updated_at: nowUtc(), dirty: true }
  await kvSet(KV, next)
  listeners.forEach((l) => l())
}

export async function markAiSettingsSent(updated_at: string) {
  const current = await getAiSettings()
  if (current.updated_at === updated_at) await kvSet(KV, { ...current, dirty: false })
}

/** The model used for photos: each VISION_* value falls back to the main model's (same rule as the server). */
export function visionConfig(v: AiValues) {
  return {
    key: v.VISION_API_KEY || v.LLM_API_KEY,
    url: (v.VISION_BASE_URL || v.LLM_BASE_URL).replace(/\/+$/, ''),
    model: v.VISION_MODEL || v.LLM_MODEL,
  }
}

export function aiReady(v: AiValues): boolean {
  const c = visionConfig(v)
  return Boolean(c.key && c.url && c.model)
}

export class RecognizeError extends Error {}

/** Turn a provider error into something a person can act on. */
export function explainHttp(status: number, body: string): string {
  const snippet = (body || '').trim().slice(0, 300)
  if (status === 0) return `网络请求失败：${snippet || '连不上模型接口'}`
  if (status === 401) return '鉴权失败：API Key 不对或没有这个模型的权限（401）'
  if (status === 403) return '没有权限调用这个模型（403），检查 Key 能用哪些模型'
  if (status === 404) return '模型或接口地址不存在（404），检查模型名和接口地址'
  if (status === 429) return '请求太频繁或额度用完了（429）'
  if (status === 402) return `账户余额不足（402）：${snippet}`
  if (status === 400 && snippet.toLowerCase().includes('image')) return `这个模型不能看图，换一个多模态模型（400）：${snippet}`
  return `接口返回 ${status}：${snippet}`
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(new RecognizeError('读不了这张图片'))
    r.readAsDataURL(blob)
  })
}

/** Send one photo to the model; returns its reply (### blocks, read by parseFoods). */
export async function recognizePhoto(image: Blob, mealHint?: string | null): Promise<string> {
  const text = mealHint ? `${prompt.trim()}\n\n补充：这一餐按「${mealHint}」归类。` : prompt.trim()
  const body = {
    temperature: 0.1,
    messages: [{ role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: await dataUrl(image) } }] }],
  }
  try {
    const reply = await chatCompletion('vision', body, { readTimeout: 150000 })
    const content = reply.choices?.[0]?.message?.content
    if (typeof content !== 'string') throw new RecognizeError('模型返回的格式不对，换个模型试试')
    return content.trim()
  } catch (e) {
    throw e instanceof RecognizeError ? e : new RecognizeError((e as Error).message)
  }
}

/** The main model, for text: free-text parsing, the assistant and the daily report. */
export function llmConfig(v: AiValues) {
  return { key: v.LLM_API_KEY, url: v.LLM_BASE_URL.replace(/\/+$/, ''), model: v.LLM_MODEL }
}

export function llmReady(v: AiValues): boolean {
  const c = llmConfig(v)
  return Boolean(c.key && c.url && c.model)
}

export class AiError extends Error {}

export interface ChatReply {
  choices?: { message?: { content?: unknown; tool_calls?: ToolCall[] }; finish_reason?: string }[]
}
export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/**
 * One chat-completions request. The phone calls the provider itself with its own key (native HTTP
 * is not subject to CORS); the PC page goes through its local server. Throws AiError with a
 * message a person can act on.
 */
export async function chatCompletion(kind: 'llm' | 'vision', body: Record<string, unknown>, opts: { readTimeout?: number } = {}): Promise<ChatReply> {
  let status: number
  let reply: unknown
  if (isNative) {
    const { values } = await getAiSettings()
    const c = kind === 'vision' ? visionConfig(values) : llmConfig(values)
    if (!c.key || !c.url || !c.model) throw new AiError('还没配置 AI 模型：在「我的 → AI 与手表设置」里填 API Key')
    try {
      const res = await CapacitorHttp.post({
        url: `${c.url}/chat/completions`,
        headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' },
        data: { ...body, model: c.model },
        connectTimeout: 20000,
        readTimeout: opts.readTimeout ?? 120000,
      })
      status = res.status
      reply = res.data
    } catch (e) {
      throw new AiError(explainHttp(0, (e as Error).message))
    }
  } else {
    const res = await api<{ status: number; body: string }>('/api/ai/relay', { method: 'POST', json: { kind, body }, timeoutMs: (opts.readTimeout ?? 120000) + 20000 })
    status = res.status
    try {
      reply = JSON.parse(res.body)
    } catch {
      reply = res.body
    }
  }
  if (typeof reply === 'string' && status === 200) {
    try {
      reply = JSON.parse(reply)
    } catch {
      /* left as text: reported below */
    }
  }
  if (status !== 200) throw new AiError(explainHttp(status, typeof reply === 'string' ? reply : JSON.stringify(reply)))
  if (!reply || typeof reply !== 'object') throw new AiError('模型返回的格式不对，换个模型试试')
  return reply as ChatReply
}

/** Text of a reply message (some providers send a list of parts). */
export function replyText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : ((p as { text?: string })?.text ?? ''))).join('')
  return ''
}
