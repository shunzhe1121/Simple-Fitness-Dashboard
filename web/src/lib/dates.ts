// Calendar dates are local 'YYYY-MM-DD' strings, compared as strings.

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const WEEK_SHORT = ['日', '一', '二', '三', '四', '五', '六']

const pad = (n: number) => String(n).padStart(2, '0')

export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayStr(): string {
  return toDateStr(new Date())
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s)
  d.setDate(d.getDate() + n)
  return toDateStr(d)
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86400000)
}

export function weekday(s: string, short = false): string {
  return (short ? WEEK_SHORT : WEEK)[parseDate(s).getDay()]
}

export function monthDay(s: string): string {
  const d = parseDate(s)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

export function relativeLabel(s: string, today = todayStr()): string {
  const diff = daysBetween(today, s)
  if (diff === 0) return '今天'
  if (diff === -1) return '昨天'
  if (diff === 1) return '明天'
  return weekday(s)
}

/** 'YYYY-MM-DDTHH:MM:SS' local → 'HH:MM' */
export function clock(localIso?: string | null): string {
  return localIso && localIso.length >= 16 ? localIso.slice(11, 16) : ''
}

/** Local 'YYYY-MM-DDTHH:MM:SS' for a Date. */
export function localIso(d: Date): string {
  return `${toDateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
