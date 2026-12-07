// AI model and Garmin account.
// The AI settings live on this device (the phone calls the model itself) and sync with the PC; the
// Garmin account is only used by the PC, so it is saved there and needs the PC to be reachable.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { AI_KEYS, getAiSettings, setAiSettings, type AiKey, type AiValues } from '../lib/ai'
import { ApiError, api, hasServer } from '../lib/api'
import { syncNow } from '../lib/sync'
import { CommitButton, Field, Sheet, cx, inputCls, toast } from '../ui/kit'

type Key = AiKey | 'GARMIN_EMAIL' | 'GARMIN_PASSWORD'
const HIDDEN: Key[] = ['LLM_API_KEY', 'VISION_API_KEY', 'GARMIN_PASSWORD']

interface Preset {
  label: string
  url: string
  model: string
}
const LLM_PRESETS: Preset[] = [
  { label: '小米 MiMo', url: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.6-flash' },
  // deepseek-flash (V4.1 Flash) reads images too, so one model covers chat, reports and photos
  { label: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
  { label: '硅基流动', url: 'https://api.siliconflow.cn/v1', model: '' },
  { label: '豆包', url: 'https://ark.cn-beijing.volces.com/api/v3', model: '' },
]
const VISION_PRESETS: Preset[] = [
  { label: '小米 MiMo', url: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.6-flash' },
  { label: '硅基流动', url: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-VL-72B-Instruct' },
  { label: '豆包', url: 'https://ark.cn-beijing.volces.com/api/v3', model: '' },
]

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e))
const isAi = (k: Key): k is AiKey => (AI_KEYS as readonly string[]).includes(k)

export function SettingsSheet({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [ai, setAi] = useState<AiValues | null>(null)
  const [garmin, setGarmin] = useState<{ email: string; passwordSet: boolean; hint: string } | null>(null)
  const [draft, setDraft] = useState<Partial<Record<Key, string>>>({})
  const [ownVision, setOwnVision] = useState(false)
  const [ownVisionSaved, setOwnVisionSaved] = useState(false)
  const online = hasServer()

  useEffect(() => {
    if (!open) return
    setDraft({})
    void getAiSettings().then(({ values }) => {
      setAi(values)
      const own = Boolean(values.VISION_API_KEY || values.VISION_BASE_URL || values.VISION_MODEL)
      setOwnVision(own)
      setOwnVisionSaved(own)
    })
    setGarmin(null)
    if (online)
      api<{ settings: Record<string, { value?: string; set?: boolean; hint?: string }> }>('/api/settings')
        .then(({ settings: s }) => setGarmin({ email: s.GARMIN_EMAIL?.value ?? '', passwordSet: Boolean(s.GARMIN_PASSWORD?.set), hint: s.GARMIN_PASSWORD?.hint ?? '' }))
        .catch(() => setGarmin(null))
  }, [open, online])

  const value = (k: Key) => draft[k] ?? (isAi(k) && !HIDDEN.includes(k) ? (ai?.[k] ?? '') : k === 'GARMIN_EMAIL' ? (garmin?.email ?? '') : '')
  const set = (k: Key, v: string) => setDraft((d) => ({ ...d, [k]: v }))
  const hiddenHint = (k: Key) => {
    const known = isAi(k) ? ai?.[k] : garmin?.passwordSet ? `····${garmin.hint}` : ''
    return known ? `已设置 ···· ${known.slice(-4)}（不改就留空）` : '粘贴进来'
  }
  const changed = Object.entries(draft).filter(([k, v]) => (HIDDEN.includes(k as Key) ? v.trim() !== '' : true)) as [Key, string][]
  const mainReady = Boolean((draft.LLM_API_KEY || ai?.LLM_API_KEY) && value('LLM_BASE_URL') && value('LLM_MODEL'))

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="AI 与手表"
      footer={
        <CommitButton
          className="w-full"
          label="保存"
          doneLabel="已保存，马上生效"
          disabled={!changed.length && ownVision === ownVisionSaved}
          run={async () => {
            const aiChanges: Partial<AiValues> = Object.fromEntries(changed.filter(([k]) => isAi(k)).map(([k, v]) => [k, v.trim()]))
            // Switching the separate vision model off clears it, so photos use the main model
            if (!ownVision && ownVisionSaved) Object.assign(aiChanges, { VISION_API_KEY: '', VISION_BASE_URL: '', VISION_MODEL: '' })
            const garminChanges = Object.fromEntries(changed.filter(([k]) => !isAi(k)))
            try {
              if (Object.keys(garminChanges).length) await api('/api/settings', { method: 'PUT', json: { values: garminChanges } })
              if (Object.keys(aiChanges).length) {
                await setAiSettings(aiChanges)
                if (online) void syncNow() // sends the new settings to the PC
              }
            } catch (e) {
              toast.error(errText(e))
              throw e
            }
            const next = await getAiSettings()
            setAi(next.values)
            setOwnVisionSaved(ownVision)
            setDraft({})
            onSaved()
          }}
        />
      }
    >
      {ai && (
        <div className="grid gap-6">
          <p className="text-[13px] leading-relaxed text-ink-2">
            拍照识别在这台设备上直接调用模型，不需要连电脑。设置会和电脑同步，在哪一端改都行，以后改的为准。Key 只能写入、不会再显示出来。
          </p>

          <Section title="AI 模型" note="拍照识别、健身助手和 AI 日报都用它" ok={mainReady}>
            <Presets presets={LLM_PRESETS} url={value('LLM_BASE_URL')} onPick={(p) => setDraft((d) => ({ ...d, LLM_BASE_URL: p.url, ...(p.model ? { LLM_MODEL: p.model } : {}) }))} />
            <Field label="API Key">
              <input className={inputCls} type="password" autoComplete="off" value={draft.LLM_API_KEY ?? ''} placeholder={hiddenHint('LLM_API_KEY')} onChange={(e) => set('LLM_API_KEY', e.target.value)} />
            </Field>
            <Field label="接口地址">
              <input className={cx(inputCls, 'num text-[14px]')} value={value('LLM_BASE_URL')} placeholder="https://…/v1" onChange={(e) => set('LLM_BASE_URL', e.target.value)} />
            </Field>
            <Field label="模型" hint="拍照识别要用能看图的模型（比如 deepseek-flash、mimo-v2.6-flash）；不能看图的话，在下面单独配一个识图模型">
              <input className={cx(inputCls, 'num text-[14px]')} value={value('LLM_MODEL')} onChange={(e) => set('LLM_MODEL', e.target.value)} />
            </Field>
          </Section>

          <div>
            <button type="button" onClick={() => setOwnVision(!ownVision)} aria-expanded={ownVision} className="flex w-full items-center justify-between py-1 text-left">
              <span>
                <span className="block text-[15px] font-bold">识图单独用另一个模型</span>
                <span className="block text-[12px] text-ink-3">{ownVision ? '拍照识别走下面这套' : '关着时，拍照识别用上面的 AI 模型'}</span>
              </span>
              <span className={cx('relative h-7 w-12 rounded-full transition-colors', ownVision ? 'bg-accent' : 'bg-line-strong')}>
                <motion.span layout className={cx('absolute top-1 h-5 w-5 rounded-full bg-white shadow', ownVision ? 'right-1' : 'left-1')} />
              </span>
            </button>
            <AnimatePresence initial={false}>
              {ownVision && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <div className="grid gap-4 pt-4">
                    <Presets presets={VISION_PRESETS} url={value('VISION_BASE_URL')} onPick={(p) => setDraft((d) => ({ ...d, VISION_BASE_URL: p.url, ...(p.model ? { VISION_MODEL: p.model } : {}) }))} />
                    <Field label="API Key" hint="留空就沿用上面 AI 模型的 Key">
                      <input className={inputCls} type="password" autoComplete="off" value={draft.VISION_API_KEY ?? ''} placeholder={hiddenHint('VISION_API_KEY')} onChange={(e) => set('VISION_API_KEY', e.target.value)} />
                    </Field>
                    <Field label="接口地址">
                      <input className={cx(inputCls, 'num text-[14px]')} value={value('VISION_BASE_URL')} placeholder="https://…/v1" onChange={(e) => set('VISION_BASE_URL', e.target.value)} />
                    </Field>
                    <Field label="模型">
                      <input className={cx(inputCls, 'num text-[14px]')} value={value('VISION_MODEL')} onChange={(e) => set('VISION_MODEL', e.target.value)} />
                    </Field>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <Section title="佳明账号" note={online ? '国内账号（garmin.cn），只存在电脑上；填好后在「佳明手表」点同步试一次' : '手表数据由电脑同步，连上电脑后才能设置'}>
            <fieldset disabled={!online || !garmin} className="grid gap-4 disabled:opacity-50">
              <Field label="邮箱">
                <input className={inputCls} type="email" autoComplete="off" value={value('GARMIN_EMAIL')} onChange={(e) => set('GARMIN_EMAIL', e.target.value)} />
              </Field>
              <Field label="密码">
                <input className={inputCls} type="password" autoComplete="off" value={draft.GARMIN_PASSWORD ?? ''} placeholder={hiddenHint('GARMIN_PASSWORD')} onChange={(e) => set('GARMIN_PASSWORD', e.target.value)} />
              </Field>
            </fieldset>
          </Section>
        </div>
      )}
    </Sheet>
  )
}

function Section({ title, note, ok, children }: { title: string; note: string; ok?: boolean; children: ReactNode }) {
  return (
    <section className="grid gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-bold">{title}</h3>
          <p className="text-[12px] text-ink-3">{note}</p>
        </div>
        {ok !== undefined && (
          <span className={cx('flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px]', ok ? 'bg-sunken text-ink-2' : 'bg-sunken text-ink-3')}>
            <span className={cx('h-1.5 w-1.5 rounded-full', ok ? 'bg-good' : 'bg-ink-3')} />
            {ok ? '可用' : '未配置'}
          </span>
        )}
      </div>
      {children}
    </section>
  )
}

function Presets({ presets, url, onPick }: { presets: Preset[]; url: string; onPick: (p: Preset) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {presets.map((p) => {
        const on = url.replace(/\/$/, '') === p.url
        return (
          <motion.button
            key={p.label}
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={() => onPick(p)}
            aria-pressed={on}
            className={cx('flex h-9 items-center gap-1 rounded-full px-3.5 text-[13px] transition-colors', on ? 'bg-accent font-semibold text-on-accent' : 'bg-sunken text-ink-2')}
          >
            {p.label}
          </motion.button>
        )
      })}
    </div>
  )
}
