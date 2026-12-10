// Log a meal: pick photos from the gallery, or type it. Typing matches the personal food
// library first (offline, free). Pasted template text (### blocks, e.g. from Doubao) is read by rules
// on the device: no model, no tokens, no PC. Only other free text goes to the PC, whose parser tries
// its rules first and asks the AI model for what is left.
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import foodPrompt from '../../../shared/prompts/food_photo.md?raw'
import { parseFreeText } from '../lib/freetext'
import { localIso, todayStr } from '../lib/dates'
import { save } from '../lib/db'
import { draftFrom, search, type FoodEntry } from '../lib/foods'
import { useLibrary } from '../lib/hooks'
import { parseFoods } from '../lib/parse'
import { parsePortion, perUnitLabel } from '../lib/portion'
import { QtyStepper } from '../ui/QtyStepper'
import { useSelectedDate } from '../lib/router'
import { MEALS, mealTypeFor } from '../lib/rules'
import type { DietDraft, DietRow } from '../lib/types'
import { IconCamera, IconCheck, IconDoc, IconPencil, IconSpark, IconX } from '../ui/icons'
import { Button, CommitButton, Segmented, Sheet, cx, fmt, inputCls, toast } from '../ui/kit'
import { FoodSheet } from './FoodSheet'

export function AddSheet({ open, onClose, onPickPhotos }: { open: boolean; onClose: () => void; onPickPhotos: () => void }) {
  const [date] = useSelectedDate(todayStr())
  const library = useLibrary()
  const [text, setText] = useState('')
  const [meal, setMeal] = useState<string>(() => mealTypeFor(localIso(new Date())) ?? MEALS[0])
  const [drafts, setDrafts] = useState<DietDraft[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [parsing, setParsing] = useState(false)

  // Text that looks like the template is read by rules right away
  const template = useMemo(() => (/###|(食物|食品|菜名|food)\s*[:：]/i.test(text) ? parseFoods(text) : []), [text])
  const matches = useMemo(() => (text.trim() && !template.length ? search(library, text) : []), [library, text, template.length])
  const frequent = useMemo(() => [...library].sort((a, b) => b.times - a.times || (a.lastDate < b.lastDate ? 1 : -1)).slice(0, 8), [library])

  const reset = () => {
    setText('')
    setDrafts([])
  }
  const close = () => {
    reset()
    onClose()
  }

  const addEntry = (e: FoodEntry) => {
    setDrafts((ds) => [...ds, draftFrom(e, text || e.name, date, meal)])
    setText('')
  }

  const addTemplate = () => {
    setDrafts((ds) => [...ds, ...template.map((f) => ({ ...f, date, meal_type: f.meal_type ?? meal, source: 'template' }))])
    setText('')
    toast.ok(`按模板读出 ${template.length} 项，没有调用 AI`)
  }

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(foodPrompt.trim())
      toast.ok('提示词已复制：发给豆包并附上照片，把它的回复粘贴回来')
    } catch {
      toast.error('复制失败，请手动长按复制')
    }
  }

  const askAi = async () => {
    setParsing(true)
    try {
      const res = await parseFreeText(text, date)
      if (!res.diet.length) {
        toast.error('没看懂，换个说法试试')
        return
      }
      setDrafts((ds) => [...ds, ...res.diet.map((d) => ({ ...d, date, meal_type: d.meal_type ?? meal }))])
      setText('')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setParsing(false)
    }
  }

  const commit = async () => {
    for (const d of drafts) await save<DietRow>('diet', { ...d, source: d.source ?? 'manual' })
    toast.ok(`已记下 ${drafts.length} 项`)
    setTimeout(close, 450)
  }

  const total = drafts.reduce((s, d) => s + (d.calories ?? 0), 0)

  return (
    <Sheet
      open={open}
      onClose={close}
      title="记一餐"
      footer={
        drafts.length > 0 ? (
          <CommitButton label={<>记下 {drafts.length} 项 · <span className="num">{fmt(total)}</span> kcal</>} doneLabel="已记下" run={commit} />
        ) : undefined
      }
    >
      <motion.button
        type="button"
        whileTap={{ scale: 0.98 }}
        onClick={onPickPhotos}
        className="flex w-full items-center gap-4 rounded-[18px] bg-accent p-4 text-left text-on-accent"
      >
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-on-accent/12">
          <IconCamera size={26} />
        </span>
        <span>
          <span className="block text-[16px] font-bold">从相册挑照片</span>
          <span className="block text-[12px] opacity-75">可以一次选好几天的，按拍摄时间自动分到哪天哪餐</span>
        </span>
      </motion.button>

      <div className="mt-5 flex items-center justify-between gap-3">
        <p className="text-[14px] font-semibold">或者打字</p>
        <Segmented label="餐次" options={MEALS.map((m) => ({ value: m, label: m.replace('餐', '') }))} value={meal} onChange={setMeal} />
      </div>
      <div className="relative mt-2">
        {/* A textarea, so pasted template text keeps its line breaks; Enter still picks, Shift+Enter breaks the line */}
        <textarea
          className={cx(inputCls, 'h-auto min-h-12 resize-none py-3 pr-10 leading-snug')}
          rows={Math.min(8, Math.max(1, text.split('\n').length))}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="牛肉面、鸡胸肉 150g、猪肉包 ×2，或粘贴模板"
          enterKeyHint="search"
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (template.length) addTemplate()
            else if (matches[0]) addEntry(matches[0])
            else if (text.trim()) void askAi()
          }}
        />
        {text && (
          <button type="button" aria-label="清空" onClick={() => setText('')} className="absolute right-1 top-1 grid h-10 w-10 place-items-center text-ink-3">
            <IconX size={16} />
          </button>
        )}
      </div>

      {template.length > 0 ? (
        <div className="mt-2 rounded-2xl border border-line bg-raised p-3">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold">
            <IconDoc size={16} />
            识别到模板，按规则读取，不调用 AI
          </p>
          <ul className="mt-2 grid gap-1">
            {template.map((f, i) => (
              <li key={i} className="flex items-baseline gap-2 text-[14px]">
                <span className="min-w-0 flex-1 truncate">
                  {f.food_name}
                  {f.amount && <span className="ml-1.5 text-[12px] text-ink-3">{f.amount}</span>}
                </span>
                <span className="num font-semibold">{f.calories == null ? '热量?' : fmt(f.calories)}</span>
              </li>
            ))}
          </ul>
          <Button variant="primary" className="mt-3 h-11 w-full" onClick={addTemplate}>
            <IconCheck size={18} />
            加入这 {template.length} 项
          </Button>
        </div>
      ) : text.trim() ? (
        <ul className="mt-2 grid gap-1">
          {matches.map((e) => (
            <li key={e.name}>
              <button type="button" onClick={() => addEntry(e)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-sunken">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px]">{e.name}</span>
                  <span className="block truncate text-[12px] text-ink-3">
                    {perUnitLabel(parsePortion(e.amount), e.calories)} · 上次 {e.amount ?? '一份'} · 吃过 {e.times} 次
                  </span>
                </span>
                <span className="num text-[15px] font-semibold">{fmt(draftFrom(e, text, date, meal).calories)}</span>
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              disabled={parsing}
              onClick={askAi}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] text-ink-2 disabled:opacity-50"
            >
              <IconSpark size={18} />
              {parsing ? 'AI 正在解析…' : `没有合适的？让 AI 解析「${text.trim()}」`}
            </button>
          </li>
        </ul>
      ) : (
        frequent.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {frequent.map((e) => (
              <button key={e.name} type="button" onClick={() => addEntry(e)} className="h-9 max-w-full truncate rounded-full bg-sunken px-3.5 text-[13px]">
                {e.name}
              </button>
            ))}
          </div>
        )
      )}

      <AnimatePresence initial={false}>
        {drafts.length > 0 && (
          <motion.ul initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-4 grid gap-2">
            {drafts.map((d, i) => (
              <motion.li key={i} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-2xl border border-line bg-raised px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{d.food_name}</span>
                    <span className="block truncate text-[12px] text-ink-3">
                      {d.meal_type} · {d.amount ?? '一份'} · 蛋白 {fmt(d.protein)}g
                    </span>
                  </span>
                  <span className="num text-[16px] font-semibold">{fmt(d.calories)}</span>
                  <button type="button" aria-label="修改" onClick={() => setEditing(i)} className="grid h-10 w-10 place-items-center text-ink-3">
                    <IconPencil size={18} />
                  </button>
                  <button type="button" aria-label="去掉" onClick={() => setDrafts((ds) => ds.filter((_, j) => j !== i))} className="grid h-10 w-10 place-items-center text-ink-3">
                    <IconX size={18} />
                  </button>
                </div>
                <div className="mt-1.5">
                  <QtyStepper size="sm" draft={d} onChange={(next) => setDrafts((ds) => ds.map((x, j) => (j === i ? next : x)))} />
                </div>
              </motion.li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>

      {drafts.length === 0 && !text && (
        <>
          <Button variant="quiet" className="mt-4 w-full" onClick={() => {
              setDrafts([{ date, meal_type: meal, food_name: '', source: 'manual' }])
              setEditing(0)
            }}>
            <IconPencil size={18} />
            手动填一项
          </Button>
          <button type="button" onClick={copyPrompt} className="mt-2 w-full py-2 text-center text-[13px] text-ink-3 underline-offset-4 hover:underline">
            复制提示词去豆包识图，结果粘贴回来（不花 token）
          </button>
        </>
      )}

      <FoodSheet
        open={editing !== null}
        title="修改这一项"
        initial={editing !== null ? drafts[editing] : null}
        onClose={() => {
          if (editing !== null && !drafts[editing]?.food_name) setDrafts((ds) => ds.filter((_, j) => j !== editing))
          setEditing(null)
        }}
        onSave={(d) => {
          setDrafts((ds) => ds.map((x, j) => (j === editing ? d : x)))
          setEditing(null)
        }}
      />
    </Sheet>
  )
}
