import { useCallback, useEffect, useRef } from 'react'

/**
 * Runs `load` now, every `ms` and when you come back to the window, so a screen that is open shows what arrived meanwhile.
 * One load at a time, none on a timer while the window is hidden. `load` applies its result only if `fresh()`: not after
 * the screen closed, and not after `drop()` (your own action just returned something newer).
 */
export function useLive(load: (fresh: () => boolean) => Promise<unknown>, ms: number): () => void {
  const latest = useRef(load)
  latest.current = load
  const turn = useRef(0)
  useEffect(() => {
    let alive = true
    let loading = false
    const run = () => {
      if (loading) return
      loading = true
      const mine = turn.current
      void latest
        .current(() => alive && mine === turn.current)
        .catch(() => {}) // the next one may work
        .finally(() => (loading = false))
    }
    const tick = () => void (document.visibilityState !== 'hidden' && run())
    run()
    const timer = setInterval(tick, ms)
    window.addEventListener('focus', tick)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [ms])
  return useCallback(() => void turn.current++, [])
}

/** The new list in the order already on screen, what is new at the end: nothing you are about to click moves. */
export function keepOrder<T extends { id: string }>(was: T[], now: T[]): T[] {
  const at = new Map(was.map((x, i) => [x.id, i]))
  return [...now].sort((a, b) => (at.get(a.id) ?? was.length) - (at.get(b.id) ?? was.length))
}
