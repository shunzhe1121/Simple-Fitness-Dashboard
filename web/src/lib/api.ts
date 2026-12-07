// Talking to the PC server. In a browser on the PC the app is served by the server itself
// (same origin, cookie auth). In the Android app it uses the paired address and token.

import { Capacitor } from '@capacitor/core'
import { kvGet, kvSet } from './db'

export interface Connection {
  url: string // e.g. http://100.101.102.103:8000
  token: string
}

export const isNative = Capacitor.isNativePlatform()

let connection: Connection | null = null

export async function loadConnection(): Promise<Connection | null> {
  connection = await kvGet<Connection | null>('connection', null)
  return connection
}

export async function setConnection(next: Connection | null): Promise<void> {
  connection = next
  await kvSet('connection', next)
}

export function getConnection(): Connection | null {
  return connection
}

/** Whether there is a server to talk to at all (the PC browser always has one). */
export function hasServer(): boolean {
  return !isNative || Boolean(connection?.url)
}

export function apiUrl(path: string): string {
  if (!isNative) return path.startsWith('/') ? `.${path}` : path
  return `${connection?.url?.replace(/\/$/, '') ?? ''}${path}`
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown; timeoutMs?: number } = {}): Promise<T> {
  if (!hasServer()) throw new ApiError('还没连接电脑', 0)
  const headers = new Headers(init.headers)
  if (isNative && connection?.token) headers.set('Authorization', `Bearer ${connection.token}`)
  let body = init.body
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json')
    body = JSON.stringify(init.json)
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 20000)
  let res: Response
  try {
    res = await fetch(apiUrl(path), { ...init, headers, body, signal: controller.signal })
  } catch {
    throw new ApiError('连不上电脑：检查电脑是否开着、手机是否连上 Tailscale', 0)
  } finally {
    clearTimeout(timer)
  }
  if (res.status === 401) throw new ApiError('连接令牌不对，请在电脑上重新扫码配对', 401)
  if (!res.ok) {
    let detail = `请求失败（${res.status}）`
    try {
      const data = await res.json()
      if (data?.detail) detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
    } catch {
      /* not JSON */
    }
    throw new ApiError(detail, res.status)
  }
  return (await res.json()) as T
}

/** Image URL for a photo stored on the PC. Native needs the token in the query (img tags send no headers). */
export function photoUrl(uid: string): string | null {
  if (!hasServer()) return null
  const url = apiUrl(`/api/photos/${uid}/image`)
  return isNative && connection?.token ? `${url}?k=${encodeURIComponent(connection.token)}` : url
}

/** Parse a pairing link: fitrec://pair?u=<url>&t=<token> (also accepts http(s) links with ?u=&t=). */
export function parsePairLink(text: string): Connection | null {
  try {
    const url = new URL(text.trim())
    const u = url.searchParams.get('u')
    const t = url.searchParams.get('t')
    if (u && t) return { url: u, token: t }
  } catch {
    /* not a URL */
  }
  return null
}

export function makePairLink(c: Connection): string {
  return `fitrec://pair?u=${encodeURIComponent(c.url)}&t=${encodeURIComponent(c.token)}`
}
