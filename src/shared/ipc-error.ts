/** What went wrong, without Electron's words around it ("Error invoking remote method 'x': Error: …"). */
export const plainError = (e: unknown): string =>
  String((e as { message?: unknown } | null)?.message ?? e).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
