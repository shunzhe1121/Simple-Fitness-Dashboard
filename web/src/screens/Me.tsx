// Goals, profile, the phone↔PC connection, watch sync, AI reports, the assistant, theme.
import { motion } from 'motion/react'
import QRCode from 'qrcode'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, api, apiUrl, getConnection, hasServer, isNative, makePairLink, parsePairLink, setConnection, type Connection } from '../lib/api'
import { monthDay, todayStr, weekday } from '../lib/dates'
import { save } from '../lib/db'
import { useGoals, useProfile, useSync } from '../lib/hooks'
import { resetAndResync, syncNow } from '../lib/sync'
import { useTheme, type ThemePref } from '../lib/theme'
import type { GoalsRow, ProfileRow } from '../lib/types'
import { IconChat, IconChevron, IconDoc, IconLink, IconMoon, IconSpark, IconSun, IconSync, IconWatch } from '../ui/icons'
import { Button, Card, CommitButton, Empty, Field, NumberInput, Segmented, Sheet, cx, fmt, inputCls, toast } from '../ui/kit'
import { SyncChip } from '../ui/SyncChip'
import { SettingsSheet } from './SettingsSheet'
import { chat as agentChat, clearHistory, loadHistory, loadPending, resolvePending, type ChatMsg } from '../lib/agent'
import { calcPlan, OPTIONS } from '../lib/nutrition'
import { latestWeight } from '../lib/records'
import { generateReport, getLocalReport, listLocalReports, mdToHtml } from '../lib/report'

interface Meta {
  today: string
  llm: { configured?: boolean; ready?: boolean } | boolean
  vision: { configured?: boolean; ready?: boolean } | boolean
  access: { enabled: boolean; token: string }
  options: { activity_levels: { value: string; label: string }[]; goal_types: { value: string; label: string }[] }
  addresses: { lan: string | null; tailscale: string | null }
}

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e))

/** Server metadata, fetched once per visit while a server is reachable. */
function useMeta() {
  const [meta, setMeta] = useState<Meta | null>(null)
  const sync = useSync()
  useEffect(() => {
    if (!hasServer()) return
    api<Meta>('/api/meta')
      .then(setMeta)
      .catch(() => setMeta(null))
  }, [sync.lastSyncAt])
  return meta
}

type Open = null | 'goals' | 'calc' | 'pair' | 'reports' | 'chat' | 'settings'

export function Me() {
  const goals = useGoals()
  const meta = useMeta()
  const [open, setOpen] = useState<Open>(null)
  const [settingsVersion, setSettingsVersion] = useState(0)
  const close = () => setOpen(null)

  return (
    <div className="safe-top px-4 [--pt-safe:16px] md:px-0 md:[--pt-safe:32px]">
      <header className="flex items-center justify-between pb-4">
        <h1 className="text-[26px] font-bold">我的</h1>
        <SyncChip />
      </header>

      <div className="grid gap-3 md:grid-cols-2 md:items-start md:gap-4">
        <GoalsCard goals={goals} onEdit={() => setOpen('goals')} onCalc={() => setOpen('calc')} />
        <div className="grid gap-3">
          <ConnectionCard onOpen={() => setOpen('pair')} />
          <Card className="overflow-hidden">
            <Row icon={<IconChat size={20} />} title="健身助手" note="用一句话记录、查询、调整计划" onClick={() => setOpen('chat')} />
            <Row icon={<IconDoc size={20} />} title="AI 日报" note="每天的饮食与训练点评" onClick={() => setOpen('reports')} />
            <GarminRow version={settingsVersion} />
            <Row icon={<IconSpark size={20} />} title="AI 与手表设置" note="API Key 和模型（识图、助手、日报用）、佳明账号" onClick={() => setOpen('settings')} />
          </Card>
          <ThemeCard />
          <DataCard />
        </div>
      </div>

      <GoalsSheet open={open === 'goals'} onClose={close} goals={goals} />
      <CalcSheet open={open === 'calc'} onClose={close} goals={goals} />
      <PairSheet open={open === 'pair'} onClose={close} meta={meta} />
      <ReportsSheet open={open === 'reports'} onClose={close} />
      <ChatSheet open={open === 'chat'} onClose={close} />
      <SettingsSheet open={open === 'settings'} onClose={close} onSaved={() => setSettingsVersion((v) => v + 1)} />
    </div>
  )
}

// ---------------------------------------------------------------- goals

function GoalsCard({ goals, onEdit, onCalc }: { goals: Partial<GoalsRow>; onEdit: () => void; onCalc: () => void }) {
  const macros = [
    { label: '蛋白质', v: goals.protein_g, c: 'bg-protein' },
    { label: '脂肪', v: goals.fat_g, c: 'bg-fat' },
    { label: '碳水', v: goals.carbs_g, c: 'bg-carbs' },
  ]
  return (
    <Card className="px-4 pb-4 pt-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[15px] font-bold">每日目标</h2>
        <span className="text-[12px] text-ink-3">TDEE {fmt(goals.tdee)} kcal</span>
      </div>
      <p className="mt-2 flex items-baseline gap-1.5">
        <span className="num-tight text-[44px] leading-none">{fmt(goals.daily_calories)}</span>
        <span className="text-[13px] text-ink-3">kcal / 天</span>
      </p>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {macros.map((m) => (
          <div key={m.label} className="rounded-2xl bg-sunken px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[12px] text-ink-2">
              <span className={cx('h-2 w-2 rounded-full', m.c)} />
              {m.label}
            </p>
            <p className="num mt-0.5 text-[18px] font-semibold">
              {fmt(m.v)}
              <span className="ml-0.5 text-[12px] font-normal text-ink-3">g</span>
            </p>
          </div>
        ))}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
        <div className="flex justify-between rounded-xl px-1 py-1">
          <dt className="text-ink-3">目标体重</dt>
          <dd className="num">{goals.target_weight ? `${fmt(goals.target_weight, 1)} kg` : '—'}</dd>
        </div>
        <div className="flex justify-between rounded-xl px-1 py-1">
          <dt className="text-ink-3">每周训练</dt>
          <dd className="num">{goals.workout_days_per_week ? `${goals.workout_days_per_week} 天` : '—'}</dd>
        </div>
      </dl>
      <div className="mt-3 flex gap-2">
        <Button className="flex-1" onClick={onEdit}>
          手动调整
        </Button>
        <Button variant="quiet" className="flex-1" onClick={onCalc} disabled={!hasServer()}>
          按资料重算
        </Button>
      </div>
    </Card>
  )
}

const GOAL_FIELDS: { key: keyof GoalsRow; label: string; step?: number }[] = [
  { key: 'daily_calories', label: '每日热量 kcal' },
  { key: 'tdee', label: 'TDEE kcal' },
  { key: 'protein_g', label: '蛋白质 g' },
  { key: 'fat_g', label: '脂肪 g' },
  { key: 'carbs_g', label: '碳水 g' },
  { key: 'target_weight', label: '目标体重 kg', step: 0.1 },
  { key: 'workout_days_per_week', label: '每周训练天数' },
]

function GoalsSheet({ open, onClose, goals }: { open: boolean; onClose: () => void; goals: Partial<GoalsRow> }) {
  const [g, setG] = useState<Partial<GoalsRow>>(goals)
  useEffect(() => {
    if (open) setG(goals)
  }, [open, goals])
  const kcal = (g.protein_g ?? 0) * 4 + (g.fat_g ?? 0) * 9 + (g.carbs_g ?? 0) * 4
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="调整目标"
      footer={
        <CommitButton
          className="w-full"
          label="保存目标"
          doneLabel="已保存"
          run={async () => {
            await save<GoalsRow>('settings', { ...g, uid: 'goals' } as GoalsRow)
            setTimeout(onClose, 500)
          }}
        />
      }
    >
      <div className="grid grid-cols-2 gap-3">
        {GOAL_FIELDS.map((f) => (
          <Field key={f.key} label={f.label}>
            <NumberInput value={g[f.key] as number | null | undefined} step={f.step} onChange={(v) => setG({ ...g, [f.key]: v })} />
          </Field>
        ))}
      </div>
      {kcal > 0 && (
        <p className="mt-3 text-[13px] text-ink-3">
          三大营养素合计 <span className="num text-ink-2">{fmt(kcal)}</span> kcal
          {g.daily_calories ? `，与每日热量相差 ${fmt(Math.abs(kcal - g.daily_calories))}` : ''}
        </p>
      )}
    </Sheet>
  )
}

function CalcSheet({ open, onClose, goals }: { open: boolean; onClose: () => void; goals: Partial<GoalsRow> }) {
  const profile = useProfile()
  const [p, setP] = useState<Partial<ProfileRow>>(profile)
  const [weight, setWeight] = useState<number | null>(null)
  const [extra, setExtra] = useState({ target_weight: goals.target_weight ?? null, workout_days_per_week: goals.workout_days_per_week ?? null })
  useEffect(() => {
    if (!open) return
    setP(profile)
    setExtra({ target_weight: goals.target_weight ?? null, workout_days_per_week: goals.workout_days_per_week ?? null })
  }, [open, profile, goals])
  const year = new Date().getFullYear()
  const options = OPTIONS
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="按资料重算目标"
      footer={
        <CommitButton
          className="w-full"
          label="重算并保存"
          doneLabel="目标已更新"
          run={async () => {
            // Calculated on this device, so it works without the PC; the goals reach the PC with the next sync
            const w = weight ?? (await latestWeight())
            const age = p.birth_year ? year - p.birth_year : null
            const missing = [!p.height && '身高', !age && '出生年份', !w && '体重'].filter(Boolean)
            if (missing.length) {
              toast.error(`还缺：${missing.join('、')}`)
              throw new Error('missing')
            }
            const plan = calcPlan({ weight: w!, height: p.height!, age: age!, gender: p.gender, activity_level: p.activity_level, goal_type: p.goal_type })
            await save<ProfileRow>('settings', { ...p, uid: 'profile', gender: plan.gender, activity_level: plan.activity_level, goal_type: plan.goal_type } as ProfileRow)
            await save<GoalsRow>('settings', {
              ...goals,
              uid: 'goals',
              bmr: plan.bmr,
              tdee: plan.tdee,
              daily_calories: plan.daily_calories,
              protein_g: plan.protein_g,
              fat_g: plan.fat_g,
              carbs_g: plan.carbs_g,
              ...extra,
            } as GoalsRow)
            if (hasServer()) void syncNow()
            setTimeout(onClose, 600)
          }}
        />
      }
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="身高 cm">
            <NumberInput value={p.height} onChange={(v) => setP({ ...p, height: v })} />
          </Field>
          <Field label="出生年份">
            <NumberInput value={p.birth_year} onChange={(v) => setP({ ...p, birth_year: v })} />
          </Field>
          <Field label="当前体重 kg" hint="不填就用最近一次称重">
            <NumberInput value={weight} step={0.1} onChange={setWeight} />
          </Field>
          <Field label="性别">
            <Segmented
              fill
              label="性别"
              options={[
                { value: 'male', label: '男' },
                { value: 'female', label: '女' },
              ]}
              value={p.gender === 'female' || p.gender === '女' ? 'female' : 'male'}
              onChange={(v) => setP({ ...p, gender: v })}
            />
          </Field>
        </div>
        <Field label="活动水平">
          <select className={inputCls} value={p.activity_level ?? ''} onChange={(e) => setP({ ...p, activity_level: e.target.value || null })}>
            <option value="">选一项</option>
            {options?.activity_levels.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="目标">
          <div className="flex flex-wrap gap-2">
            {options?.goal_types.map((o) => (
              <Chip key={o.value} on={p.goal_type === o.value} onClick={() => setP({ ...p, goal_type: o.value })}>
                {o.label}
              </Chip>
            ))}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="目标体重 kg">
            <NumberInput value={extra.target_weight} step={0.1} onChange={(v) => setExtra({ ...extra, target_weight: v })} />
          </Field>
          <Field label="每周训练天数">
            <NumberInput value={extra.workout_days_per_week} onChange={(v) => setExtra({ ...extra, workout_days_per_week: v })} />
          </Field>
        </div>
      </div>
    </Sheet>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.96 }}
      onClick={onClick}
      aria-pressed={on}
      className={cx('h-10 rounded-full px-4 text-[14px] transition-colors', on ? 'bg-accent font-semibold text-on-accent' : 'bg-sunken text-ink-2')}
    >
      {children}
    </motion.button>
  )
}

// ---------------------------------------------------------------- rows

function Row({ icon, title, note, onClick, disabled, trailing }: { icon: ReactNode; title: string; note?: string; onClick?: () => void; disabled?: boolean; trailing?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex w-full items-center gap-3 border-t border-line px-4 py-3.5 text-left first:border-t-0 disabled:opacity-45">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sunken text-ink-2">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        {note && <span className="block truncate text-[12px] text-ink-3">{note}</span>}
      </span>
      {trailing ?? <IconChevron size={16} className="text-ink-3" />}
    </button>
  )
}

// ---------------------------------------------------------------- connection

function ConnectionCard({ onOpen }: { onOpen: () => void }) {
  const sync = useSync()
  const conn = getConnection()
  const when = sync.lastSyncAt ? new Date(sync.lastSyncAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : null
  const note = isNative
    ? conn
      ? `${conn.url.replace(/^https?:\/\//, '')}${when ? ` · ${when} 同步` : ''}`
      : '还没配对，数据只在这台手机上'
    : '用手机扫码，把这台电脑配给手机'
  return (
    <Card className="overflow-hidden">
      <Row icon={<IconLink size={20} />} title={isNative ? '连接电脑' : '连接手机'} note={note} onClick={onOpen} />
    </Card>
  )
}

function PairSheet({ open, onClose, meta }: { open: boolean; onClose: () => void; meta: Meta | null }) {
  return (
    <Sheet open={open} onClose={onClose} title={isNative ? '连接电脑' : '连接手机'}>
      {isNative ? <PhonePair onDone={onClose} /> : <PcPair meta={meta} />}
    </Sheet>
  )
}

function PcPair({ meta }: { meta: Meta | null }) {
  const candidates = [meta?.addresses.tailscale, meta?.addresses.lan].filter((x): x is string => Boolean(x))
  const [url, setUrl] = useState('')
  const [svg, setSvg] = useState('')
  useEffect(() => {
    if (!url && candidates.length) setUrl(candidates[0])
  }, [candidates.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const token = meta?.access.enabled ? meta.access.token : ''
  const link = url && token ? makePairLink({ url, token }) : ''
  useEffect(() => {
    if (!link) return setSvg('')
    QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1b2638', light: '#ffffff' } }).then(setSvg)
  }, [link])

  if (!meta) return <Empty title="正在读取电脑信息…" />
  if (!meta.access.enabled)
    return (
      <Empty title="访问令牌关着">
        在 <code>.env</code> 里把 ACCESS_TOKEN 设为一串随机字符（或删掉这一行让程序自动生成），重启后再来。
      </Empty>
    )
  return (
    <div className="grid gap-4">
      <ol className="grid gap-1.5 text-[13px] leading-relaxed text-ink-2">
        <li>1. 手机和电脑都装好 Tailscale 并登录同一个账号（离家也能连）；只在家用 Wi-Fi 也行。</li>
        <li>2. 手机装好「健身记录」App，用系统相机或扫一扫扫下面的码，会自动打开 App 完成配对。</li>
      </ol>
      <div className="mx-auto grid w-full max-w-[260px] place-items-center rounded-3xl bg-white p-4">
        {svg ? <div className="aspect-square w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="aspect-square w-full" />}
      </div>
      <Field label="手机用这个地址找电脑" hint={candidates.some((c) => c.includes('://100.')) ? '100.x 开头的是 Tailscale 地址，出门也能用' : '没检测到 Tailscale：只能在同一 Wi-Fi 下同步'}>
        <div className="flex flex-wrap gap-2">
          {candidates.map((c) => (
            <Chip key={c} on={url === c} onClick={() => setUrl(c)}>
              <span className="num">{c.replace(/^https?:\/\//, '')}</span>
            </Chip>
          ))}
        </div>
        <input className={cx(inputCls, 'num mt-1')} value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="http://100.x.x.x:8000" />
      </Field>
      <Field label="扫不了码时，把这串链接发到手机上粘贴">
        <div className="flex gap-2">
          <input className={cx(inputCls, 'num text-[13px]')} readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <Button
            variant="quiet"
            onClick={async () => {
              await navigator.clipboard?.writeText(link)
              toast.ok('已复制')
            }}
          >
            复制
          </Button>
        </div>
      </Field>
    </div>
  )
}

function PhonePair({ onDone }: { onDone: () => void }) {
  const conn = getConnection()
  const sync = useSync()
  const [text, setText] = useState('')
  const parsed = parsePairLink(text)
  const connect = async (c: Connection) => {
    await setConnection(c)
    await resetAndResync()
  }
  return (
    <div className="grid gap-4">
      {conn && (
        <Card className="bg-sunken px-4 py-3">
          <p className="text-[12px] text-ink-3">已连接</p>
          <p className="num mt-0.5 text-[15px] font-semibold">{conn.url}</p>
          <p className="mt-1 text-[12px] text-ink-2">{sync.phase === 'error' || sync.phase === 'offline' ? sync.message ?? '暂时连不上' : sync.lastSyncAt ? `最近同步 ${new Date(sync.lastSyncAt).toLocaleString('zh-CN')}` : '等待第一次同步'}</p>
        </Card>
      )}
      <p className="text-[13px] leading-relaxed text-ink-2">在电脑上打开「我的 → 连接手机」，用手机相机扫码即可。扫不了时，把电脑上复制的链接粘贴到这里：</p>
      <Field label="配对链接">
        <input className={cx(inputCls, 'num text-[13px]')} value={text} onChange={(e) => setText(e.target.value)} placeholder="fitrec://pair?u=…&t=…" />
      </Field>
      <CommitButton
        className="w-full"
        label="连接"
        doneLabel="已连接"
        disabled={!parsed}
        run={async () => {
          await connect(parsed!)
          setText('')
          setTimeout(onDone, 600)
        }}
      />
      {conn && (
        <Button
          variant="ghost"
          className="text-bad"
          onClick={async () => {
            await setConnection(null)
            toast.ok('已断开，记录仍保留在手机上')
            onDone()
          }}
        >
          断开连接
        </Button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Garmin

interface GarminStatus {
  configured: boolean
  last_sync: { date: string; synced_at: string } | null
}

function GarminRow({ version }: { version: number }) {
  const [status, setStatus] = useState<GarminStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const sync = useSync()
  useEffect(() => {
    if (!hasServer()) return
    api<GarminStatus>('/api/garmin/status')
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [sync.lastSyncAt, version])
  const note = !hasServer() ? '需要连接电脑' : !status ? '…' : !status.configured ? '在下面的「AI 与手表设置」里填佳明账号' : status.last_sync ? `同步到 ${monthDay(status.last_sync.date)} · ${status.last_sync.synced_at.slice(5, 16)}` : '还没同步过'
  return (
    <Row
      icon={<IconWatch size={20} />}
      title="佳明手表"
      note={note}
      disabled={!status?.configured || busy}
      onClick={async () => {
        setBusy(true)
        try {
          await api('/api/garmin/sync', { method: 'POST', json: { days: 7 }, timeoutMs: 120000 })
          await syncNow()
          toast.ok('已同步最近 7 天手表数据')
        } catch (e) {
          toast.error(errText(e))
        } finally {
          setBusy(false)
        }
      }}
      trailing={
        <span className={cx('grid h-9 w-9 place-items-center rounded-full text-ink-2', busy && 'animate-spin')}>
          <IconSync size={18} />
        </span>
      }
    />
  )
}

// ---------------------------------------------------------------- reports
// In the app, reports are written on the phone and kept there; reports the PC made are listed too
// while it is reachable. The PC page keeps using the server.

interface ReportItem {
  date: string
  local: boolean
}

function ReportsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [list, setList] = useState<ReportItem[] | null>(null)
  const [date, setDate] = useState<string | null>(null)
  const [html, setHtml] = useState<string>('')
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    const local: ReportItem[] = isNative ? (await listLocalReports()).map((r) => ({ date: r.date, local: true })) : []
    let remote: ReportItem[] = []
    if (hasServer())
      try {
        remote = (await api<{ reports: { date: string }[] }>('/api/reports?limit=30')).reports.map((r) => ({ date: r.date, local: false }))
      } catch (e) {
        if (!isNative) setError(errText(e))
      }
    const seen = new Set(local.map((r) => r.date))
    setList([...local, ...remote.filter((r) => !seen.has(r.date))].sort((x, y) => (x.date < y.date ? 1 : -1)))
  }
  useEffect(() => {
    if (!open) return
    setDate(null)
    setError(null)
    void load()
  }, [open])
  useEffect(() => {
    if (!date) return
    setHtml('')
    setError(null)
    void (async () => {
      const local = isNative ? await getLocalReport(date) : null
      if (local) return setHtml(mdToHtml(local.content))
      try {
        setHtml((await api<{ report: { html: string } }>(`/api/reports/${date}?html=true`)).report.html)
      } catch (e) {
        setError(errText(e))
      }
    })()
  }, [date])

  const today = todayStr()
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={
        date ? (
          <button type="button" className="flex items-center gap-1" onClick={() => setDate(null)}>
            <IconChevron dir="left" size={18} />
            {monthDay(date)} 日报
          </button>
        ) : (
          'AI 日报'
        )
      }
      footer={
        !date && (
          <CommitButton
            className="w-full"
            label="生成今天的日报"
            doneLabel="已生成"
            run={async () => {
              try {
                if (isNative) await generateReport(today)
                else await api('/api/reports/generate', { method: 'POST', json: { date: today, force: true }, timeoutMs: 120000 })
              } catch (e) {
                toast.error(errText(e))
                throw e
              }
              await load()
              setDate(today)
            }}
          />
        )
      }
    >
      {error && <p className="text-[13px] text-bad">{error}</p>}
      {date ? (
        html ? (
          <article className="report text-[15px] leading-relaxed" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          !error && <Empty title="正在打开…" />
        )
      ) : list && !list.length ? (
        <Empty title="还没有日报" />
      ) : (
        <ul className="-mx-1">
          {(list ?? []).map((r) => (
            <li key={r.date}>
              <button type="button" onClick={() => setDate(r.date)} className="flex w-full items-center gap-3 rounded-xl px-1 py-3 text-left">
                <span className="text-[15px] font-semibold">{monthDay(r.date)}</span>
                <span className="text-[13px] text-ink-3">{weekday(r.date)}</span>
                {isNative && !r.local && <span className="text-[12px] text-ink-3">电脑上的</span>}
                <IconChevron size={16} className="ml-auto text-ink-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}

// ---------------------------------------------------------------- assistant
// In the app the assistant runs on the phone (lib/agent.ts) against the phone's own data, so it
// needs no PC; the PC page uses the server's assistant.

interface Pending {
  id: string | number
  summary: string | null
}

function ChatSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    if (isNative) {
      void loadHistory().then(setMsgs)
      void loadPending().then(setPending)
      return
    }
    api<{ messages: ChatMsg[] }>('/api/agent/history?limit=40')
      .then((r) => setMsgs(r.messages.filter((m) => m.role === 'user' || m.role === 'assistant')))
      .catch(() => {})
    api<{ pending: Pending[] }>('/api/pending')
      .then((r) => setPending(r.pending))
      .catch(() => {})
  }, [open])
  // Block body on purpose: newer Chrome returns a Promise from scrollIntoView, and React would call
  // whatever an effect returns as its cleanup ("is not a function")
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [msgs, pending, busy])

  const send = async () => {
    const message = text.trim()
    if (!message || busy) return
    setText('')
    setMsgs((m) => [...m, { role: 'user', content: message }])
    setBusy(true)
    try {
      let reply: string
      let fresh: Pending[]
      let changed: boolean
      if (isNative) {
        const r = await agentChat(message)
        ;[reply, fresh, changed] = [r.reply, r.pending, r.dataChanged]
      } else {
        const r = await api<{ reply: string; pending: Pending[]; data_changed: boolean }>('/api/agent/chat', { method: 'POST', json: { message }, timeoutMs: 120000 })
        ;[reply, fresh, changed] = [r.reply, r.pending ?? [], r.data_changed]
      }
      setMsgs((m) => [...m, { role: 'assistant', content: reply }])
      if (fresh.length) setPending((p) => [...fresh, ...p.filter((x) => !fresh.some((y) => y.id === x.id))])
      if (changed && hasServer()) void syncNow()
    } catch (e) {
      setMsgs((m) => [...m, { role: 'assistant', content: errText(e) }])
    } finally {
      setBusy(false)
    }
  }

  const resolve = async (p: Pending, ok: boolean) => {
    try {
      if (isNative) await resolvePending(String(p.id), ok)
      else await api(`/api/pending/${p.id}/${ok ? 'confirm' : 'cancel'}`, { method: 'POST' })
      setPending((xs) => xs.filter((x) => x.id !== p.id))
      if (ok) {
        if (hasServer()) void syncNow()
        toast.ok('已执行')
      }
    } catch (e) {
      toast.error(errText(e))
    }
  }

  const clear = async () => {
    try {
      if (isNative) await clearHistory()
      else await api('/api/agent/history', { method: 'DELETE' })
      setMsgs([])
    } catch (e) {
      toast.error(errText(e))
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-baseline gap-3">
          健身助手
          {msgs.length > 0 && (
            <button type="button" onClick={() => void clear()} className="text-[13px] font-normal text-ink-3">
              清空对话
            </button>
          )}
        </span>
      }
      footer={
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <input className={inputCls} value={text} onChange={(e) => setText(e.target.value)} placeholder="比如：今晚吃了两碗米饭和一份红烧肉" enterKeyHint="send" />
          <Button type="submit" variant="primary" disabled={!text.trim() || busy}>
            发送
          </Button>
        </form>
      }
    >
      <div className="grid gap-2.5 pb-1">
        {!msgs.length && <Empty title="想记什么、问什么，直接说">它能帮你记录饮食和训练、查看近况、调整目标；改数据前会先让你确认。</Empty>}
        {msgs.map((m, i) => (
          <div key={i} className={cx('max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[15px] leading-relaxed', m.role === 'user' ? 'ml-auto bg-accent text-on-accent' : 'bg-sunken text-ink')}>
            {m.content}
          </div>
        ))}
        {busy && <div className="w-16 rounded-2xl bg-sunken px-3.5 py-2.5 text-center text-ink-3">…</div>}
        {pending.map((p) => (
          <Card key={p.id} className="border border-line-strong px-4 py-3">
            <p className="text-[12px] text-ink-3">等你确认</p>
            <p className="mt-0.5 text-[14px]">{p.summary ?? '一项修改'}</p>
            <div className="mt-2.5 flex gap-2">
              <Button variant="primary" className="h-10 flex-1" onClick={() => void resolve(p, true)}>
                确认
              </Button>
              <Button className="h-10 flex-1" onClick={() => void resolve(p, false)}>
                取消
              </Button>
            </div>
          </Card>
        ))}
        <div ref={end} />
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------- theme & data

function ThemeCard() {
  const [pref, setPref] = useTheme()
  const opts: { value: ThemePref; label: string; icon?: ReactNode }[] = [
    { value: 'system', label: '跟随系统' },
    { value: 'light', label: '浅色', icon: <IconSun size={16} /> },
    { value: 'dark', label: '深色', icon: <IconMoon size={16} /> },
  ]
  return (
    <Card className="flex items-center justify-between gap-3 px-4 py-3">
      <span className="text-[15px] font-semibold">外观</span>
      <div role="radiogroup" aria-label="外观" className="flex rounded-[14px] bg-sunken p-1">
        {opts.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={pref === o.value}
            onClick={(e) => setPref(o.value, { x: e.clientX, y: e.clientY })}
            className={cx('flex h-9 items-center gap-1 rounded-[10px] px-3 text-[13px] transition-colors', pref === o.value ? 'bg-raised font-semibold text-ink shadow-sm' : 'text-ink-2')}
          >
            {o.icon}
            {o.label}
          </button>
        ))}
      </div>
    </Card>
  )
}

function DataCard() {
  const sync = useSync()
  return (
    <Card className="overflow-hidden">
      <Row
        icon={<IconSync size={20} />}
        title="立即同步"
        note={sync.phase === 'unpaired' ? '还没连接电脑' : sync.message ?? (sync.lastSyncAt ? `最近 ${new Date(sync.lastSyncAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` : '')}
        disabled={!hasServer()}
        onClick={() => void syncNow()}
      />
      {!isNative && (
        <a href={apiUrl('/api/export?format=json')} className="flex w-full items-center gap-3 border-t border-line px-4 py-3.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sunken text-ink-2">
            <IconDoc size={20} />
          </span>
          <span className="flex-1">
            <span className="block text-[15px] font-semibold">导出全部数据</span>
            <span className="block text-[12px] text-ink-3">JSON，含饮食、训练、身体与目标</span>
          </span>
        </a>
      )}
    </Card>
  )
}
