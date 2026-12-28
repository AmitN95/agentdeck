import { useEffect, useState } from 'react'

/** How long a panel takes to fold away; the same as the closing animation in styles.css. */
export const CLOSE_MS = 160

/** Keeps a closed panel on screen for its closing animation: `mounted` to render it, `leaving` while it folds away. */
export function useClosing(open: boolean): { mounted: boolean; leaving: boolean } {
  const [kept, setKept] = useState(open)
  if (open && !kept) setKept(true)
  useEffect(() => {
    if (open) return
    const t = setTimeout(() => setKept(false), CLOSE_MS)
    return () => clearTimeout(t)
  }, [open])
  // Where nothing can animate (tests), it closes at once.
  const leaving = !open && kept && typeof Element.prototype.getAnimations === 'function'
  return { mounted: open || leaving, leaving }
}
