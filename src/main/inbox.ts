import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AppCommand, Notice, NoticeKind } from '../shared/types'

const KEEP = 100

/** The newest KEEP, and every notice that holds a text: it is the only copy, so only the person discards it. */
const kept = (items: Notice[]) => {
  let n = 0
  return items.filter((i) => i.text || ++n <= KEEP)
}

/** What the two commands are about: a newer notice about the same thing replaces the older one. */
const about = (kind: NoticeKind, c: AppCommand) => `${kind}:${c.type}:${'id' in c ? c.id : 'key' in c ? c.key : ''}`

/**
 * Every notice AgentDeck raises, kept for the bell whether or not a desktop notification was shown: you may have been
 * looking at the window, have that kind turned off, or be away.
 */
export class Inbox {
  private items: Notice[]

  constructor(
    private readonly file: string,
    private readonly changed: (items: Notice[]) => void = () => undefined
  ) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as Notice[]
      this.items = Array.isArray(saved) ? kept(saved.filter((n) => n?.id && n.command?.type)) : []
    } catch {
      this.items = []
    }
  }

  list(): Notice[] {
    return this.items
  }

  add(note: { kind: NoticeKind; title: string; body: string; text?: string; command: AppCommand }): void {
    // A notice that carries a text never replaces one with another text: each is the only copy.
    const id = about(note.kind, note.command) + (note.text ? `:${createHash('sha256').update(note.text).digest('hex')}` : '')
    // Tools and updates have no id of their own: the newest one says it all.
    const { kind, title, body, text, command } = note
    this.save([{ id, kind, title, body, ...(text ? { text } : {}), command, at: Date.now(), read: false }, ...this.items.filter((n) => n.id !== id)])
  }

  /** Marks one, or all, as seen. */
  read(id?: string): void {
    this.save(this.items.map((n) => (!id || n.id === id ? { ...n, read: true } : n)))
  }

  /** Removes one, or all but those holding a text, which go one at a time. */
  dismiss(id?: string): void {
    this.save(this.items.filter((n) => (id ? n.id !== id : !!n.text)))
  }

  private save(items: Notice[]): void {
    this.items = kept(items)
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(this.items), { mode: 0o600 })
    } catch {
      /* kept in memory: the bell still works until you quit */
    }
    this.changed(this.items)
  }
}
