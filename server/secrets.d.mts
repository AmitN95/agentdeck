export function findSecret(text: string): string | null
export function secretIn(value: unknown): { field: string; what: string } | null
export function secretMessage(found: { field: string; what: string }): string
