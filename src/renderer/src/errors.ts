/** What went wrong, without Electron's words around it. */
export const cleanError = (e: unknown) =>
  String((e as { message?: unknown } | null)?.message ?? e).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
