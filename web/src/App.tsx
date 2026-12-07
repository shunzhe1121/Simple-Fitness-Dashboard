import { App as CapApp } from '@capacitor/app'
import { motion } from 'motion/react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { isNative, loadConnection, parsePairLink, setConnection } from './lib/api'
import { go, useRoute, type Route } from './lib/router'
import { resetAndResync, startSync } from './lib/sync'
import { deviceId } from './lib/device'
import { queuePhotos } from './lib/photos'
import { handleBack } from './ui/back'
import { IconCamera, IconList, IconToday, IconTrend, IconUser } from './ui/icons'
import { cx, toast, Toaster } from './ui/kit'
import { AddSheet } from './screens/AddSheet'
import { Log } from './screens/Log'
import { Me } from './screens/Me'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { Review } from './screens/Review'
import { Today } from './screens/Today'

// Charts pull in recharts; load them only when the trends screen opens
const Trends = lazy(() => import('./screens/Trends').then((m) => ({ default: m.Trends })))

const NAV: { route: Route; label: string; icon: typeof IconToday }[] = [
  { route: 'today', label: '今日', icon: IconToday },
  { route: 'log', label: '记录', icon: IconList },
  { route: 'trends', label: '趋势', icon: IconTrend },
  { route: 'me', label: '我的', icon: IconUser },
]

export default function App() {
  const route = useRoute()
  const [ready, setReady] = useState(false)
  const [adding, setAdding] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let stop: (() => void) | undefined
    Promise.all([loadConnection(), deviceId()]).then(() => {
      setReady(true)
      stop = startSync()
    })
    return () => stop?.()
  }, [])

  // Android: hardware back closes sheets, then walks back through screens; a scanned pairing QR opens the app
  useEffect(() => {
    if (!isNative) return
    const subs = [
      CapApp.addListener('backButton', () => {
        if (handleBack()) return
        if (location.hash && !location.hash.startsWith('#/today')) history.back()
        else void CapApp.minimizeApp()
      }),
      CapApp.addListener('appUrlOpen', async ({ url }) => {
        const conn = parsePairLink(url)
        if (!conn) return
        await setConnection(conn)
        toast.ok('已连接电脑，正在同步')
        await resetAndResync()
      }),
    ]
    return () => subs.forEach((s) => void s.then((h) => h.remove()))
  }, [])

  const pickPhotos = () => fileInput.current?.click()
  const onPicked = async (files: FileList | null) => {
    if (!files?.length) return
    const list = [...files]
    if (fileInput.current) fileInput.current.value = ''
    setAdding(false)
    try {
      const { skipped } = await queuePhotos(list)
      if (skipped) toast.ok(skipped === list.length ? '这些照片之前都加过了' : `${skipped} 张之前加过，已跳过`)
      go('review')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  if (!ready) return null

  return (
    <div className="mx-auto flex h-full max-w-[1180px] md:gap-6 md:px-6">
      {/* Side rail on wide screens */}
      <nav aria-label="页面" className="hidden w-[208px] shrink-0 flex-col gap-1 py-8 md:flex">
        <div className="mb-6 flex items-center gap-2.5 px-3">
          <Logo />
          <b className="text-[16px]">健身记录</b>
        </div>
        {NAV.map((n) => (
          <button
            key={n.route}
            type="button"
            onClick={() => go(n.route)}
            aria-current={route === n.route ? 'page' : undefined}
            className={cx('flex h-11 items-center gap-3 rounded-xl px-3 text-[15px]', route === n.route ? 'bg-surface font-semibold' : 'text-ink-2 hover:bg-surface/60')}
          >
            <n.icon size={20} />
            {n.label}
          </button>
        ))}
        <button type="button" onClick={() => setAdding(true)} className="mt-4 flex h-12 items-center justify-center gap-2 rounded-2xl bg-accent font-semibold text-on-accent">
          <IconCamera size={20} />
          记一餐
        </button>
      </nav>

      <main className="relative min-w-0 flex-1 overflow-x-clip overflow-y-auto overscroll-contain pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-10">
        {/* Keyed by route, so leaving a screen that crashed clears the error */}
        <ErrorBoundary key={route}>
          {route === 'today' && <Today onAdd={() => setAdding(true)} />}
          {route === 'log' && <Log />}
          {route === 'trends' && (
            <Suspense fallback={null}>
              <Trends />
            </Suspense>
          )}
          {route === 'me' && <Me />}
          {route === 'review' && <Review onPickMore={pickPhotos} />}
        </ErrorBoundary>
      </main>

      {/* Bottom bar on phones, with the add button in the middle */}
      {route !== 'review' && (
        <nav aria-label="页面" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden">
          <div className="grid h-[64px] grid-cols-5 items-center">
            {NAV.slice(0, 2).map((n) => (
              <NavButton key={n.route} active={route === n.route} label={n.label} icon={n.icon} onClick={() => go(n.route)} />
            ))}
            <div className="grid place-items-center">
              <motion.button
                type="button"
                aria-label="记一餐"
                whileTap={{ scale: 0.92 }}
                onClick={() => setAdding(true)}
                className="-mt-7 grid h-[58px] w-[58px] place-items-center rounded-full bg-accent text-on-accent shadow-[var(--shadow-float)]"
              >
                <IconCamera size={24} />
              </motion.button>
            </div>
            {NAV.slice(2).map((n) => (
              <NavButton key={n.route} active={route === n.route} label={n.label} icon={n.icon} onClick={() => go(n.route)} />
            ))}
          </div>
        </nav>
      )}

      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => onPicked(e.target.files)} />
      <AddSheet open={adding} onClose={() => setAdding(false)} onPickPhotos={pickPhotos} />
      <Toaster />
    </div>
  )
}

function NavButton({ active, label, icon: Icon, onClick }: { active: boolean; label: string; icon: typeof IconToday; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? 'page' : undefined} className={cx('flex h-full flex-col items-center justify-center gap-0.5 text-[11px]', active ? 'font-semibold text-ink' : 'text-ink-3')}>
      <Icon size={22} />
      {label}
    </button>
  )
}

export function Logo({ size = 26 }: { size?: number }) {
  // Same artwork as the launcher icon: a glass leaf with a pulse line
  return <img src="./icon-192.png" width={size} height={size} alt="" aria-hidden="true" className="block shrink-0" />
}
