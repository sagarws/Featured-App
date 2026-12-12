import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import type { Result } from '@shared/types/agent'
import type { TerminalStatus } from '@shared/types/terminal'

/** Remote Terminal status: fetched once, then pushed by the main process on every change. */
export const useTerminalStatus = (): [TerminalStatus | null, (r: Promise<Result<TerminalStatus>>) => Promise<boolean>] => {
  const [status, setStatus] = useState<TerminalStatus | null>(null)

  useEffect(() => {
    const api = window.printAgent.terminal
    const off = api.onStatus(setStatus)
    void api.getStatus().then(r => (r.ok ? setStatus(r.value) : toast.error(r.error)))
    return off
  }, [])

  /** Run an action; show its error, or take its new status. */
  const run = async (request: Promise<Result<TerminalStatus>>): Promise<boolean> => {
    const r = await request
    if (!r.ok) {
      toast.error(r.error)
      return false
    }
    setStatus(r.value)
    return true
  }

  return [status, run]
}

/** Seconds left until `at`, ticking. */
export const useCountdown = (at: number | null): number => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (at === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [at])
  return at === null ? 0 : Math.max(0, Math.round((at - now) / 1000))
}

export const ago = (at: number | null): string => {
  if (!at) return 'never'
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  return new Date(at).toLocaleDateString()
}
