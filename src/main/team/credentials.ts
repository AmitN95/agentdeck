import { closeSync, openSync, rmSync, statSync } from 'node:fs'
import type { TeamConfig } from '../../shared/types'
import { hostIn, unreachable } from './backend'

/**
 * The team server signs you in with an access token that lasts an hour and a refresh token that changes on every use.
 * This keeps the pair current. The app, its hooks and its MCP process share one config file, so only one of them
 * refreshes at a time and the others read what it wrote.
 */

/** Refreshed this long before it runs out, so a slow request does not arrive with a dead token. */
const EARLY = 120_000

export interface CredentialStore {
  /** The team's saved config, or null when this one is not (or no longer) the saved one. */
  saved(): TeamConfig | null
  /** Writes the config the credentials belong to. */
  save(): void
  /** A file only one process at a time can hold. */
  lockFile: string
}

interface Pair {
  token: string
  refreshToken: string
  expiresIn: number
}

export async function withFileLock<T>(file: string, work: () => Promise<T>, wait = 100, stale = 30_000): Promise<T> {
  for (;;) {
    try {
      closeSync(openSync(file, 'wx', 0o600))
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      // Left by a process that died.
      try {
        if (Date.now() - statSync(file).mtimeMs > stale) rmSync(file, { force: true })
      } catch {
        continue
      }
      await new Promise((r) => setTimeout(r, wait))
    }
  }
  try {
    return await work()
  } finally {
    rmSync(file, { force: true })
  }
}

export class Credentials {
  /** The server said it has no rotating sign-ins: not asked again by this process. */
  private old = false
  private busy: Promise<void> | null = null

  constructor(
    private config: TeamConfig,
    private store: CredentialStore
  ) {}

  /**
   * The token to send. `rejected` is one the server just refused, so a new pair is needed whatever its age.
   * Redeems an invite code, swaps a long-lived token for a rotating one, or refreshes, as the config calls for.
   */
  async token(base: string, rejected?: string): Promise<string> {
    if (this.due(rejected)) {
      this.busy ??= withFileLock(this.store.lockFile, () => this.renew(base, rejected)).finally(() => (this.busy = null))
      await this.busy
    }
    return this.config.token!
  }

  private due(rejected?: string): boolean {
    const c = this.config
    if (rejected !== undefined) return c.token === rejected && !!c.refreshToken
    if (c.token?.startsWith('inv_')) return true
    if (c.refreshToken) return (c.expiresAt ?? 0) - Date.now() < EARLY
    return !this.old
  }

  private async renew(base: string, rejected?: string): Promise<void> {
    // Another process may have done it while we waited for the lock.
    const now = this.store.saved()
    if (now?.token && now.token !== this.config.token) {
      Object.assign(this.config, { token: now.token, refreshToken: now.refreshToken, expiresAt: now.expiresAt })
      if (!this.due(rejected)) return
    }
    const c = this.config
    const post = (path: string, body: unknown, token?: string) =>
      fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(8000)
      }).catch((e: Error) => {
        throw unreachable(base, e)
      })
    const invite = c.token!.startsWith('inv_')
    const res = invite
      ? await post('/v1/invites/redeem', { invite: c.token })
      : c.refreshToken
        ? await post('/v1/session/refresh', { refreshToken: c.refreshToken })
        : await post('/v1/session', {}, c.token)
    if (!res.ok) {
      // A server from before rotating sign-ins, or one whose members are managed by its host: the token stays as it is.
      if (!invite && !c.refreshToken && [400, 401, 403, 404].includes(res.status)) return void (this.old = true)
      const said = ((await res.json().catch(() => ({}))) as { error?: string }).error
      if (!said && res.status === 401) throw new Error(`${hostIn(base)} did not accept this ${invite ? 'invite code' : 'sign-in'}.`)
      throw new Error(`${hostIn(base)} answered ${res.status}: ${said ?? 'sign-in failed'}`)
    }
    const pair = (await res.json()) as Partial<Pair>
    if (!pair.token || !pair.refreshToken) return void (this.old = true)
    Object.assign(c, { token: pair.token, refreshToken: pair.refreshToken, expiresAt: Date.now() + (pair.expiresIn ?? 3600) * 1000 })
    this.store.save()
  }
}
