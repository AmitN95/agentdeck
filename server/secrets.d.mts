export function findSecret(text: string): string | null
export function secretIn(value: unknown, options?: { remotes?: boolean }): { field: string; what: string } | null
export function secretMessage(found: { field: string; what: string }): string
