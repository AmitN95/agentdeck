/** What the window may ask the system for: putting text on the clipboard. Camera, microphone, location and the rest: never. */
export const mayUse = (permission: string): boolean => permission === 'clipboard-sanitized-write'

/** Settings as the window may change them: the folders are chosen in a system dialog, so it can only turn them off. */
export function windowPatch<T extends object>(patch: T): Partial<T> {
  const out = { ...(patch && typeof patch === 'object' ? patch : {}) } as Record<string, unknown>
  for (const k of ['knowledgeDir', 'backupDir']) if (k in out && out[k] !== '') delete out[k]
  return out as Partial<T>
}
