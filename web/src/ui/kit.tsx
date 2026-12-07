// Small building blocks shared by every screen.
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { IconCheck, IconX } from './icons'
import { pushBack } from './back'

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ')
}

export const fmt = (v: number | null | undefined, digits = 0) =>
  v == null || Number.isNaN(v) ? '—' : Number(v).toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: 0 })

/** A number that rolls up to its value on first show and to each new value after. */
export function Rolling({ value, digits = 0, className }: { value: number | null; digits?: number; className?: string }) {
  const reduce = useReducedMotion()
  const mv = useMotionValue(0)
  const text = useTransform(mv, (v) => fmt(v, digits))
  useEffect(() => {
    if (value == null) return
    if (reduce) {
      mv.jump(value)
      return
    }
    const controls = animate(mv, value, { duration: 0.9, ease: [0.2, 0.7, 0.2, 1] })
    return () => controls.stop()
  }, [value, reduce, mv])
  if (value == null) return <span className={className}>—</span>
  return <motion.span className={className}>{text}</motion.span>
}

type Variant = 'primary' | 'ghost' | 'quiet' | 'danger'

export function Button({
  children,
  onClick,
  variant = 'ghost',
  className,
  disabled,
  type = 'button',
  ariaLabel,
}: {
  children: ReactNode
  onClick?: () => void
  variant?: Variant
  className?: string
  disabled?: boolean
  type?: 'button' | 'submit'
  ariaLabel?: string
}) {
  const styles: Record<Variant, string> = {
    primary: 'bg-accent text-on-accent font-semibold',
    ghost: 'border border-line-strong bg-transparent text-ink',
    quiet: 'bg-sunken text-ink',
    danger: 'bg-bad text-white font-semibold',
  }
  return (
    <motion.button
      type={type}
      aria-label={ariaLabel}
      whileTap={disabled ? undefined : { scale: 0.97 }}
      onClick={onClick}
      disabled={disabled}
      className={cx('inline-flex h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-5 text-[15px] transition-opacity disabled:opacity-40', styles[variant], className)}
    >
      {children}
    </motion.button>
  )
}

/**
 * The commit button: shows progress, then a clear done state before handing control back.
 * `run` resolves when the work is done.
 */
export function CommitButton({ label, doneLabel, run, disabled, className }: { label: ReactNode; doneLabel: string; run: () => Promise<void>; disabled?: boolean; className?: string }) {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const click = async () => {
    if (phase !== 'idle') return
    setPhase('busy')
    try {
      await run()
      setPhase('done')
    } catch {
      setPhase('idle')
    }
  }
  return (
    <motion.button
      type="button"
      onClick={click}
      disabled={disabled || phase !== 'idle'}
      whileTap={{ scale: 0.98 }}
      animate={{ backgroundColor: phase === 'done' ? 'var(--good)' : 'var(--accent)' }}
      transition={{ duration: 0.3 }}
      className={cx('relative flex h-14 w-full items-center justify-center gap-2 overflow-hidden rounded-2xl text-[15px] font-semibold text-on-accent disabled:cursor-default', disabled && phase === 'idle' && 'opacity-40', className)}
    >
      <AnimatePresence mode="wait" initial={false}>
        {phase === 'done' ? (
          <motion.span key="done" className="flex items-center gap-2 text-white" initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>
            <motion.span initial={{ scale: 0.4 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }}>
              <IconCheck size={20} />
            </motion.span>
            {doneLabel}
          </motion.span>
        ) : phase === 'busy' ? (
          <motion.span key="busy" className="flex gap-1.5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {[0, 1, 2].map((i) => (
              <motion.i key={i} className="block h-1.5 w-1.5 rounded-full bg-on-accent" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ repeat: Infinity, duration: 0.9, delay: i * 0.15 }} />
            ))}
          </motion.span>
        ) : (
          <motion.span key="idle" className="flex items-center gap-2" initial={{ y: -14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 14, opacity: 0 }}>
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  )
}

/** Tri-state checkbox: a day's box shows "some" when only part of its photos are picked. */
export function Check({ state, onChange, label }: { state: 'on' | 'off' | 'some'; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === 'some' ? 'mixed' : state === 'on'}
      aria-label={label}
      onClick={onChange}
      className="grid h-11 w-11 shrink-0 place-items-center -m-2.5"
    >
      <motion.span
        animate={{ backgroundColor: state === 'off' ? 'rgba(0,0,0,0)' : 'var(--accent)', borderColor: state === 'off' ? 'var(--line-strong)' : 'var(--accent)' }}
        transition={{ duration: 0.18 }}
        className="grid h-[22px] w-[22px] place-items-center rounded-[7px] border-2 text-on-accent"
      >
        <AnimatePresence initial={false}>
          {state === 'on' && (
            <motion.span key="on" initial={{ scale: 0.3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.3, opacity: 0 }}>
              <IconCheck size={14} />
            </motion.span>
          )}
          {state === 'some' && <motion.i key="some" className="block h-[2.5px] w-2.5 rounded bg-on-accent" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} />}
        </AnimatePresence>
      </motion.span>
    </button>
  )
}

/** Bottom sheet on phones, centred panel on wide screens. Closes on the Android back button. */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const titleId = useId()
  useEffect(() => (open ? pushBack(onClose) : undefined), [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
          <motion.div className="absolute inset-0 bg-[rgba(15,24,34,0.42)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => info.offset.y > 120 && onClose()}
            className="safe-bottom relative flex max-h-[92dvh] w-full flex-col rounded-t-[26px] bg-surface shadow-[var(--shadow-float)] md:max-w-xl md:rounded-[26px]"
          >
            <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-line-strong md:hidden" />
            <header className="flex shrink-0 items-center justify-between px-5 pb-2 pt-3">
              <h2 id={titleId} className="text-[17px] font-bold">
                {title}
              </h2>
              <button type="button" aria-label="关闭" onClick={onClose} className="-mr-2 grid h-11 w-11 place-items-center rounded-full text-ink-3">
                <IconX size={20} />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
            {footer && <footer className="shrink-0 border-t border-line px-5 pb-4 pt-3">{footer}</footer>}
          </motion.section>
        </div>
      )}
    </AnimatePresence>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    // content-start: in a two-column form the row is as tall as the taller field (e.g. one with a hint);
    // without it the shorter field's rows stretch and its control drifts down out of line
    <label className="grid content-start gap-1.5 text-[13px] text-ink-2">
      <span>{label}</span>
      {children}
      {hint && <span className="text-[12px] text-ink-3">{hint}</span>}
    </label>
  )
}

export const inputCls =
  'h-12 w-full rounded-xl border border-line-strong bg-raised px-3.5 text-[16px] text-ink outline-none transition-shadow focus:border-accent focus:shadow-[0_0_0_1px_var(--accent)] placeholder:text-ink-3'

export function NumberInput({ value, onChange, step = 1, placeholder }: { value: number | null | undefined; onChange: (v: number | null) => void; step?: number; placeholder?: string }) {
  return (
    <input
      className={cx(inputCls, 'num')}
      inputMode="decimal"
      type="number"
      step={step}
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    />
  )
}

/**
 * fill: span the full width with equal segments at input height (h-12), so it lines up with
 * the text inputs beside it in a form grid. Without it the control hugs its labels.
 */
export function Segmented<T extends string>({ options, value, onChange, label, fill }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string; fill?: boolean }) {
  const id = useId()
  return (
    <div role="radiogroup" aria-label={label} className={cx('relative rounded-[14px] bg-sunken p-1', fill ? 'flex w-full' : 'inline-flex justify-self-start')}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx('relative z-10 rounded-[10px] px-3.5 text-[14px] transition-colors', fill ? 'h-10 flex-1' : 'h-9', value === o.value ? 'font-semibold text-ink' : 'text-ink-2')}
        >
          {value === o.value && <motion.span layoutId={`seg-${id}`} className="absolute inset-0 -z-10 rounded-[10px] bg-raised shadow-sm" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('rounded-[var(--radius-card)] bg-surface', className)}>{children}</section>
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-2 py-8 text-center">
      <p className="text-[15px] font-semibold text-ink-2">{title}</p>
      {children && <div className="mt-1.5 text-[13px] text-ink-3">{children}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- toast

type ToastMsg = { id: number; text: string; tone: 'ok' | 'error' }
let pushToast: (t: Omit<ToastMsg, 'id'>) => void = () => {}
export const toast = {
  ok: (text: string) => pushToast({ text, tone: 'ok' }),
  error: (text: string) => pushToast({ text, tone: 'error' }),
}

export function Toaster() {
  const [items, setItems] = useState<ToastMsg[]>([])
  useEffect(() => {
    let id = 0
    pushToast = (t) => {
      const item = { ...t, id: ++id }
      setItems((xs) => [...xs, item])
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== item.id)), 2600)
    }
  }, [])
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 px-4 pt-[calc(env(safe-area-inset-top)+12px)]" aria-live="polite">
      <AnimatePresence>
        {items.map((t) => (
          <motion.div
            key={t.id}
            initial={{ y: -16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -16, opacity: 0 }}
            className={cx('max-w-md rounded-2xl px-4 py-2.5 text-[14px] font-medium shadow-[var(--shadow-float)]', t.tone === 'error' ? 'bg-bad text-white' : 'bg-accent text-on-accent')}
          >
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
