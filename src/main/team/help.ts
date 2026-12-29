// Team help inside the app. The app's sign-in is a file that agents on this computer can read, so approving needs a
// second secret: made here, switched on by the person on the team's web page, and kept encrypted by the system
// keychain. The server holds only its hash (server/help.mjs).
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { HELP_ACTIONS, type HelpAction, type HelpData, type HelpTeam } from '../../shared/help'

export interface Vault {
  isEncryptionAvailable(): boolean
  encryptString(text: string): Buffer
  decryptString(data: Buffer): string
}

/** The secret and the server it was made for: it is never sent anywhere else. */
interface Key {
  server: string
  secret: string
}

export class HelpApprovals {
  private memory = new Map<string, Key>()

  constructor(
    private file: string,
    private vault: Vault,
    /**
     * keep: write it down. Only where the keychain keeps other programs of the same user out (macOS); elsewhere it is
     * held in memory and allowed again after a restart. unsafe: why no key may be used at all right now.
     */
    private options: { keep?: boolean; unsafe?: () => string | null } = {}
  ) {}

  private keeps(): boolean {
    return this.options.keep !== false && this.vault.isEncryptionAvailable()
  }

  private saved(): Record<string, string> {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, string>
    } catch {
      return {}
    }
  }

  private write(all: Record<string, string>): void {
    writeFileSync(this.file, JSON.stringify(all), { mode: 0o600 })
    try {
      chmodSync(this.file, 0o600)
    } catch {
      /* Windows */
    }
  }

  private key(team: string): Key | undefined {
    const held = this.memory.get(team)
    if (held) return held
    const kept = this.saved()[team]
    if (!kept || !this.keeps()) return undefined
    try {
      const key = JSON.parse(this.vault.decryptString(Buffer.from(kept, 'base64'))) as Key
      this.memory.set(team, key)
      return key
    } catch {
      return undefined
    }
  }

  /** This computer's secret for a team on this server; nothing for any other address the team's file may now name. */
  secret(team: string, server: string): string | undefined {
    if (this.options.unsafe?.()) return undefined
    const key = this.key(team)
    return key?.server === server ? key.secret : undefined
  }

  /** What the web page is given: the secret's hash and the code a person compares. Makes the secret the first time. */
  offer(team: string, server: string): { hash: string; code: string } {
    const unsafe = this.options.unsafe?.()
    if (unsafe) throw new Error(unsafe)
    let secret = this.secret(team, server)
    if (!secret) {
      secret = randomBytes(32).toString('base64url')
      this.memory.set(team, { server, secret })
      if (this.keeps()) this.write({ ...this.saved(), [team]: this.vault.encryptString(JSON.stringify({ server, secret })).toString('base64') })
    }
    const hash = createHash('sha256').update(secret).digest('hex')
    return { hash, code: codeOf(hash) }
  }

  forget(team: string): void {
    this.memory.delete(team)
    const all = this.saved()
    if (team in all) {
      delete all[team]
      this.write(all)
    }
  }
}

/** Long enough that another secret cannot be searched for that shows the same. */
const codeOf = (hash: string): string => hash.slice(0, 16).toUpperCase().replace(/(.{4})(?!$)/g, '$1-')

/** What this needs of a team. */
export interface HelpSource {
  id: string
  name: string
  helpCall<T>(path: string, approval: string | undefined, body?: unknown): Promise<T>
  helpInApp(): Promise<boolean>
  helpUrl(): Promise<string>
  /** Which server this is, stable between starts (a tunnel's local port is not). */
  helpServer(): string
}

/**
 * Every team whose server can show help in the app. A server that does not even say what it can do is left out (it may
 * have no help at all); one that has help and then fails says why.
 */
export async function helpTeams(teams: HelpSource[], approvals: HelpApprovals): Promise<HelpTeam[]> {
  const found = await Promise.all(
    teams.map(async (t): Promise<HelpTeam | null> => {
      if (!(await t.helpInApp().catch(() => false))) return null
      try {
        const server = (await t.helpUrl()).replace(/\/board(#.*)?$/, '')
        return { id: t.id, name: t.name, server, data: await t.helpCall<HelpData>('', approvals.secret(t.id, t.helpServer())) }
      } catch (e) {
        return { id: t.id, name: t.name, error: (e as Error).message }
      }
    })
  )
  return found.filter((t): t is HelpTeam => !!t)
}

export function helpDo(team: HelpSource, approvals: HelpApprovals, action: HelpAction, body: unknown): Promise<unknown> {
  // The renderer names the action: only these become a path.
  if (!HELP_ACTIONS.includes(action)) throw new Error('Unknown action')
  return team.helpCall(`/${action}`, approvals.secret(team.id, team.helpServer()), body ?? {})
}
