// Sheets for a workout and a body measurement.
import { useEffect, useState } from 'react'
import { remove, save } from '../lib/db'
import type { BodyRow, WorkoutRow } from '../lib/types'
import { Button, Field, NumberInput, Sheet, cx, inputCls, toast } from '../ui/kit'

const CATEGORIES = ['胸', '背', '肩', '腿', '手臂', '核心', '全身', '有氧']

export function WorkoutSheet({ open, onClose, date, row }: { open: boolean; onClose: () => void; date: string; row?: WorkoutRow | null }) {
  const [w, setW] = useState<Partial<WorkoutRow>>({})
  useEffect(() => setW(row ?? { date, category: '' }), [row, date, open])
  const submit = async () => {
    await save<WorkoutRow>('workout', { ...w, date: w.date ?? date, category: w.category!, source: w.source ?? 'manual' })
    toast.ok(row ? '已更新训练' : '已记下训练')
    onClose()
  }
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={row ? '编辑训练' : '记一次训练'}
      footer={
        <div className="flex gap-3">
          {row && (
            <Button variant="ghost" className="text-bad" onClick={() => remove('workout', row.uid).then(onClose)}>
              删除
            </Button>
          )}
          <Button variant="primary" className="flex-1" disabled={!w.category} onClick={submit}>
            保存
          </Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <div>
          <p className="mb-2 text-[13px] text-ink-2">练了哪里</p>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={w.category === c}
                onClick={() => setW({ ...w, category: c })}
                className={cx('h-10 rounded-xl border px-4 text-[14px]', w.category === c ? 'border-accent bg-accent font-semibold text-on-accent' : 'border-line-strong')}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="时长 分钟">
            <NumberInput value={w.duration_min} onChange={(v) => setW({ ...w, duration_min: v })} />
          </Field>
          <Field label="消耗 kcal">
            <NumberInput value={w.calories} onChange={(v) => setW({ ...w, calories: v })} />
          </Field>
        </div>
        <Field label="备注">
          <input className={inputCls} value={w.note ?? ''} onChange={(e) => setW({ ...w, note: e.target.value || null })} placeholder="可不填" />
        </Field>
      </div>
    </Sheet>
  )
}

export function BodySheet({ open, onClose, date, row }: { open: boolean; onClose: () => void; date: string; row?: BodyRow | null }) {
  const [b, setB] = useState<Partial<BodyRow>>({})
  useEffect(() => setB(row ?? { date }), [row, date, open])
  const submit = async () => {
    await save<BodyRow>('body', { ...b, date: b.date ?? date, source: b.source ?? 'manual' })
    toast.ok('已记下')
    onClose()
  }
  const empty = b.weight == null && b.body_fat == null && b.waist == null
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={row ? '编辑身体数据' : '记体重和围度'}
      footer={
        <Button variant="primary" className="w-full" disabled={empty} onClick={submit}>
          保存
        </Button>
      }
    >
      <div className="grid gap-4">
        <Field label="体重 kg" hint="早上空腹、上完厕所后称，每周看平均值">
          <NumberInput value={b.weight} step={0.1} onChange={(v) => setB({ ...b, weight: v })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="腰围 cm" hint="肚脐水平">
            <NumberInput value={b.waist} step={0.1} onChange={(v) => setB({ ...b, waist: v })} />
          </Field>
          <Field label="体脂 %">
            <NumberInput value={b.body_fat} step={0.1} onChange={(v) => setB({ ...b, body_fat: v })} />
          </Field>
        </div>
      </div>
    </Sheet>
  )
}
