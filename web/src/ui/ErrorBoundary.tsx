// Keeps one broken screen from blanking the whole app: shows what failed and a way back.
import { Component, type ReactNode } from 'react'

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error(error)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="safe-top grid place-items-center px-6 py-24 text-center [--pt-safe:16px]">
        <p className="text-[17px] font-bold">这一页出了点问题</p>
        <p className="mt-2 max-w-[320px] break-words text-[13px] text-ink-3">{this.state.error.message}</p>
        <button type="button" onClick={() => location.reload()} className="mt-5 h-11 rounded-full bg-accent px-6 text-[15px] font-semibold text-on-accent">
          重新加载
        </button>
      </div>
    )
  }
}
