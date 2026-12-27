import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A swarm: the session that split a job (the lead) and the sessions working on its parts, which can message each other.
 * As in parallel.ts, the app and each agent's tool server talk through files in the team's folder: the app writes who is
 * in the swarm, the server writes messages and what was read. A message is information, never an instruction.
 */
export const LEAD = 'lead'
export const EVERYONE = 'all'
/** The sender of a message the person wrote in the app. No member can take this name. */
export const PERSON = 'the person running the swarm'
export const MESSAGE_TYPES = ['question', 'answer', 'heads-up', 'done'] as const
export const MAX_MESSAGE = 2000
/** An idle agent is nudged about new messages at most this often; reading them itself is not limited. */
export const NUDGE_EVERY = 2 * 60_000
/** A question nobody answers stops holding its asker's task open after this long. */
export const QUESTION_HOLDS = 30 * 60_000

export interface Member {
  sessionId: string
  name: string
  title: string
  /** Its task is over: it takes no more messages. */
  done?: boolean
}

export interface Roster {
  /** The lead's session id. */
  swarm: string
  me: string
  members: Member[]
  /** The swarm reached a limit and waits for a person. */
  paused?: boolean
}

export interface Message {
  id: string
  from: string
  to: string
  type: (typeof MESSAGE_TYPES)[number]
  text: string
  at: number
}

const safe = (id: string) => id.replace(/[^\w-]/g, '')
const rosterFile = (teamDir: string, sessionId: string) => join(teamDir, 'swarm', 'members', `${safe(sessionId)}.json`)
const seenFile = (teamDir: string, sessionId: string) => join(teamDir, 'swarm', 'seen', `${safe(sessionId)}.json`)
const mailDir = (teamDir: string, swarm: string) => join(teamDir, 'swarm', 'mail', safe(swarm))

function writeJson(file: string, value: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${randomBytes(3).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  renameSync(tmp, file)
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

export function writeRosters(teamDir: string, swarm: string, members: Member[], paused = false): void {
  for (const m of members) {
    const roster: Roster = { swarm, me: m.name, members, ...(paused && { paused }) }
    if (JSON.stringify(readRoster(teamDir, m.sessionId)) !== JSON.stringify(roster)) writeJson(rosterFile(teamDir, m.sessionId), roster)
  }
}

export const readRoster = (teamDir: string, sessionId: string): Roster | undefined => readJson<Roster>(rosterFile(teamDir, sessionId))

export function messages(teamDir: string, swarm: string): Message[] {
  const dir = mailDir(teamDir, swarm)
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'))
  } catch {
    return []
  }
  return names.flatMap((n) => readJson<Message>(join(dir, n)) ?? []).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

const forMe = (m: Message, me: string) => m.from !== me && (m.to === me || m.to === EVERYONE)

export function unread(teamDir: string, sessionId: string): Message[] {
  const roster = readRoster(teamDir, sessionId)
  if (!roster) return []
  const seen = new Set(readJson<string[]>(seenFile(teamDir, sessionId)) ?? [])
  return messages(teamDir, roster.swarm).filter((m) => forMe(m, roster.me) && !seen.has(m.id))
}

/** Returns what has not been read and marks it read. */
export function read(teamDir: string, sessionId: string): Message[] {
  const fresh = unread(teamDir, sessionId)
  if (fresh.length) writeJson(seenFile(teamDir, sessionId), [...(readJson<string[]>(seenFile(teamDir, sessionId)) ?? []), ...fresh.map((m) => m.id)])
  return fresh
}

/** Throws with a message the agent can act on. */
export function send(teamDir: string, sessionId: string, to: string, type: string, text: string, now = Date.now()): Message {
  const roster = readRoster(teamDir, sessionId)
  if (!roster) throw new Error('You are not in a swarm: propose_tasks starts one, once a person approves it.')
  if (roster.paused) throw new Error('The swarm reached its limit and is paused until a person allows more. Finish your own part and end your turn.')
  if (roster.members.some((m) => m.name === to && m.done)) throw new Error(`${to} has finished and takes no more messages.`)
  const others = roster.members.filter((m) => m.name !== roster.me).map((m) => m.name)
  if (to !== EVERYONE && !others.includes(to)) throw new Error(`"to" is one of: ${[...others, EVERYONE].join(', ')}.`)
  if (!(MESSAGE_TYPES as readonly string[]).includes(type)) throw new Error(`"type" is one of: ${MESSAGE_TYPES.join(', ')}.`)
  const body = text.trim().slice(0, MAX_MESSAGE)
  if (!body) throw new Error('"text" is required.')
  const message: Message = { id: `${now}-${randomBytes(4).toString('hex')}`, from: roster.me, to, type: type as Message['type'], text: body, at: now }
  writeJson(join(mailDir(teamDir, roster.swarm), `${message.id}.json`), message)
  return message
}

/** A message from the person, written by the app. Held, like any other, while the swarm is paused. */
export function post(teamDir: string, swarm: string, to: string, text: string, now = Date.now()): void {
  const body = text.trim().slice(0, MAX_MESSAGE)
  if (!body) return
  const message: Message = { id: `${now}-${randomBytes(4).toString('hex')}`, from: PERSON, to, type: 'heads-up', text: body, at: now }
  writeJson(join(mailDir(teamDir, swarm), `${message.id}.json`), message)
}

/**
 * Whether a member is still in conversation: it has unread messages, or asked a question nobody it asked has answered.
 * `gone` names members that can no longer answer. A quiet agent in this state has not finished.
 */
export function waitingOnPeer(teamDir: string, sessionId: string, gone: string[] = [], now = Date.now()): boolean {
  const roster = readRoster(teamDir, sessionId)
  if (!roster) return false
  if (unread(teamDir, sessionId).length) return true
  const all = messages(teamDir, roster.swarm)
  return all.some((q, i) => {
    if (q.from !== roster.me || q.type !== 'question' || now - q.at > QUESTION_HOLDS) return false
    const asked = q.to === EVERYONE ? roster.members.map((m) => m.name).filter((n) => n !== roster.me) : [q.to]
    if (asked.every((n) => gone.includes(n))) return false
    return !all.slice(i + 1).some((a) => asked.includes(a.from) && forMe(a, roster.me))
  })
}
