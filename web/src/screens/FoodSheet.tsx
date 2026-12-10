// Create or edit one food entry. Used by Today, Log and the photo review.
import { useEffect, useState } from 'react'
import { MEALS } from '../lib/rules'
import type { DietDraft } from '../lib/types'
import { QtyStepper } from '../ui/QtyStepper'
import { Button, Field, NumberInput, Segmented, Sheet, inputCls } from '../ui/kit'

export function FoodSheet({
  open,
  initial,
  title,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean
  initial: DietDraft | null
  title: string
  onClose: () => void
  onSave: (d: DietDraft) => void | Promise<void>
  onDelete?: () => void | Promise<void>
}) {
  const [d, setD] = useState<DietDraft | null>(initial)
  useEffect(() => setD(initial), [initial])
  if (!d) return <Sheet open={false} onClose={onClose} title={title}>{null}</Sheet>
  const set = (patch: Partial<DietDraft>) => setD({ ...d, ...patch })
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div className="flex gap-3">
          {onDelete && (
            <Button variant="ghost" className="text-bad" onClick={() => void onDelete()}>
              删除
            </Button>
          )}
          <Button variant="primary" className="flex-1" disabled={!d.food_name.trim()} onClick={() => void onSave({ ...d, food_name: d.food_name.trim() })}>
            保存
          </Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <Segmented fill label="餐次" options={MEALS.map((m) => ({ value: m, label: m }))} value={d.meal_type ?? MEALS[0]} onChange={(m) => set({ meal_type: m })} />
        <Field label="吃了什么">
          <input className={inputCls} value={d.food_name} onChange={(e) => set({ food_name: e.target.value })} placeholder="清汤牛肉面" />
        </Field>
        <Field label="数量" hint="改数量，热量和三大营养素按比例一起变">
          <QtyStepper draft={d} onChange={setD} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="分量">
            <input className={inputCls} value={d.amount ?? ''} onChange={(e) => set({ amount: e.target.value || null })} placeholder="240g" />
          </Field>
          <Field label="热量 kcal">
            <NumberInput value={d.calories} onChange={(v) => set({ calories: v })} />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="蛋白质 g">
            <NumberInput value={d.protein} step={0.1} onChange={(v) => set({ protein: v })} />
          </Field>
          <Field label="脂肪 g">
            <NumberInput value={d.fat} step={0.1} onChange={(v) => set({ fat: v })} />
          </Field>
          <Field label="碳水 g">
            <NumberInput value={d.carbs} step={0.1} onChange={(v) => set({ carbs: v })} />
          </Field>
        </div>
        <Field label="日期">
          <input className={inputCls + ' num'} type="date" value={d.date} onChange={(e) => e.target.value && set({ date: e.target.value })} />
        </Field>
      </div>
    </Sheet>
  )
}
