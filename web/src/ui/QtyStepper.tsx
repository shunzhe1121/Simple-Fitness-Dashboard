// − 3 个 + : change how many units of a food, and its calories and macros follow.
import { useEffect, useState } from 'react'
import { formatAmount, parsePortion, perUnitLabel, scaleNutrition } from '../lib/portion'
import type { DietDraft } from '../lib/types'
import { IconMinus, IconPlus } from './icons'
import { cx } from './kit'

/** The draft with `qty` units, scaled from its current amount and values. */
export function withQty<T extends DietDraft>(d: T, qty: number): T {
  const p = parsePortion(d.amount)
  if (!(qty > 0) || qty === p.qty) return d
  return { ...d, ...scaleNutrition(d, p.qty, qty), amount: formatAmount(p, qty) }
}

export function QtyStepper({ draft, onChange, size = 'md', showPerUnit = true }: { draft: DietDraft; onChange: (d: DietDraft) => void; size?: 'sm' | 'md'; showPerUnit?: boolean }) {
  const p = parsePortion(draft.amount)
  const counted = p.unit !== 'g' && p.unit !== 'ml'
  const [typed, setTyped] = useState(String(p.qty))
  useEffect(() => setTyped(String(p.qty)), [p.qty])
  const min = counted ? 0.5 : p.step
  const set = (q: number) => onChange(withQty(draft, Math.max(min, Math.round(q * 10) / 10)))
  const btn = cx('grid shrink-0 place-items-center rounded-full bg-sunken text-ink-2 active:bg-line disabled:opacity-40', size === 'sm' ? 'h-8 w-8' : 'h-11 w-11')
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <button type="button" aria-label="少一点" className={btn} disabled={p.qty <= min} onClick={() => set(p.qty - (counted && p.qty <= 1 ? 0.5 : p.step))}>
        <IconMinus size={size === 'sm' ? 16 : 18} />
      </button>
      <label className="flex items-baseline gap-0.5">
        <input
          aria-label="数量"
          inputMode="decimal"
          className={cx('num rounded-lg bg-transparent text-center font-semibold outline-none focus:bg-sunken', size === 'sm' ? 'w-10 text-[15px]' : 'w-14 text-[17px]')}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => {
            const q = Number(typed)
            if (q > 0) set(q)
            else setTyped(String(p.qty))
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <span className="text-[13px] text-ink-2">{p.unit}</span>
      </label>
      <button type="button" aria-label="多一点" className={btn} onClick={() => set(p.qty + (counted && p.qty < 1 ? 0.5 : p.step))}>
        <IconPlus size={size === 'sm' ? 16 : 18} />
      </button>
      {showPerUnit && <span className="ml-1 truncate text-[12px] text-ink-3">{perUnitLabel(p, draft.calories)}</span>}
    </span>
  )
}
