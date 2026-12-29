// Where the team tests find a team server. The tests are the same for every one: what differs is only how each is
// started, and how a test reads its database or restarts it. Chosen with TEAM_TEST_SERVER:
//   docker    the default: the server's own image on Postgres, from docker-compose.yml
//   postgres  server/index.mjs run here, on the Postgres in TEAM_TEST_DATABASE_URL (a new database, dropped afterwards)
//   d1        the same rules on D1 storage, on a stand-in for D1 over SQLite. TEAM_TEST_D1=<a module whose open() answers a D1>
//             uses that one instead.
//   url       a server that is already running at TEAM_TEST_URL, with this file's TOKEN as its admin token
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The admin token every stack uses. */
export const TOKEN = 'test-team-token-0123456789'

export interface Stack {
  url: string
  /** Runs SQL and returns what `psql -At` prints: rows on lines, columns joined with |. Missing where a test cannot reach the database. */
  sql?: (query: string) => Promise<string>
  /** Drops every open connection to the database, as a restart does. */
  restartDatabase?: () => Promise<void>
  restartServer?: () => Promise<void>
  /** Whether the server process ever stopped by itself. */
  crashed?: () => boolean
  /** The server applies its own schema when it starts, on a database made by an older version too. */
  upgradesItself?: boolean
  /** Docker Compose, for what only runs there: the backup scripts, Supabase. */
  compose?: (...args: string[]) => Buffer
  stop: () => Promise<void>
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function up(url: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) return
    await wait(250)
  }
  throw new Error(`No team server at ${url}`)
}

function docker(): Stack {
  const compose = (...args: string[]) =>
    execFileSync('docker', ['compose', '-f', join(import.meta.dirname, 'docker-compose.yml'), ...args], { stdio: 'pipe' })
  compose('up', '-d', '--build', '--wait')
  return {
    url: 'http://127.0.0.1:18787',
    sql: async (query) => {
      try {
        return String(compose('exec', '-T', 'db', 'psql', '-U', 'agentdeck', '-d', 'agentdeck', '-v', 'ON_ERROR_STOP=1', '-Atc', query)).trim()
      } catch (e) {
        throw new Error(String((e as { stderr?: Buffer }).stderr ?? e))
      }
    },
    restartDatabase: async () => void compose('restart', 'db'),
    restartServer: async () => void compose('restart', 'server'),
    crashed: () => String(compose('logs', 'server')).includes('Node.js v'),
    upgradesItself: true,
    compose,
    stop: async () => void compose('down', '-v')
  }
}

interface Client {
  connect(): Promise<void>
  query(q: string): Promise<{ rows: Record<string, unknown>[] } | { rows: Record<string, unknown>[] }[]>
  end(): Promise<void>
}

async function postgres(): Promise<Stack> {
  const main = process.env.TEAM_TEST_DATABASE_URL
  if (!main) throw new Error('TEAM_TEST_DATABASE_URL: a Postgres where this test may create a database')
  const server = join(import.meta.dirname, '../../server')
  // The server's own copy of the driver: `npm ci` in server/.
  const { Client } = createRequire(join(server, 'index.mjs'))('pg') as { Client: new (o: { connectionString: string }) => Client }
  const ask = async (database: string, query: string): Promise<string> => {
    const client = new Client({ connectionString: database })
    await client.connect()
    try {
      const out = [await client.query(query)].flat().at(-1)!
      return out.rows.map((r) => Object.values(r).join('|')).join('\n')
    } finally {
      await client.end()
    }
  }
  const name = `agentdeck_team_test_${Date.now()}`
  await ask(main, `create database ${name}`)
  const database = Object.assign(new URL(main), { pathname: `/${name}` }).href
  const url = 'http://127.0.0.1:18787'
  let output = ''
  let died = false
  let child: ReturnType<typeof spawn>
  const start = async () => {
    const env = { ...process.env, DATABASE_URL: database, TEAM_TOKEN: TOKEN, PORT: '18787', HISTORY_DAYS: '30' }
    const mine = (child = spawn(process.execPath, ['index.mjs'], { cwd: server, env }))
    const said = (d: Buffer) => {
      output += d
      if (process.env.TEAM_TEST_VERBOSE) process.stderr.write(d)
    }
    mine.stdout!.on('data', said)
    mine.stderr!.on('data', said)
    mine.on('exit', (code) => (died ||= !!code))
    await up(url)
  }
  const halt = () =>
    new Promise<void>((done) => {
      child.once('exit', () => done())
      child.kill()
    })
  await start()
  return {
    url,
    sql: (query) => ask(database, query),
    restartDatabase: async () => void (await ask(main, `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${name}'`)),
    restartServer: async () => {
      await halt()
      await start()
    },
    crashed: () => died || output.includes('Node.js v'),
    upgradesItself: true,
    stop: async () => {
      await halt()
      await ask(main, `drop database ${name}`)
    }
  }
}

async function d1(): Promise<Stack> {
  const load = (file: string) => import(pathToFileURL(resolve(import.meta.dirname, file)).href)
  const [{ teamServer }, { d1: storage }, { listen, boardPages }, { openD1 }] = await Promise.all(['../../server/core.mjs', '../../server/d1.mjs', '../../server/http.mjs', './d1.mjs'].map(load))
  const db = process.env.TEAM_TEST_D1 ? await (await load(resolve(process.env.TEAM_TEST_D1))).open() : openD1()
  let http: ReturnType<typeof listen>
  const url = 'http://127.0.0.1:18787'
  const start = async () => {
    http = listen(teamServer({ pool: storage(db), adminTokens: [TOKEN], pages: boardPages() }), 18787)
    await up(url)
  }
  const halt = async () => {
    http.closeAllConnections()
    await new Promise((done) => http.close(done))
  }
  await start()
  return {
    url,
    sql: async (query) => {
      const { results } = await db.prepare(query).all()
      return results.map((r: Record<string, unknown>) => Object.values(r).join('|')).join('\n')
    },
    restartServer: async () => {
      await halt()
      await start()
    },
    stop: async () => {
      await halt()
      await db.close?.()
    }
  }
}

async function running(): Promise<Stack> {
  const url = process.env.TEAM_TEST_URL?.replace(/\/$/, '')
  if (!url) throw new Error('TEAM_TEST_URL: the address of the team server to test')
  await up(url)
  return { url, stop: async () => {} }
}

const STACKS: Record<string, () => Stack | Promise<Stack>> = { docker, postgres, d1, url: running }

export async function startStack(): Promise<Stack> {
  const kind = process.env.TEAM_TEST_SERVER || 'docker'
  if (!Object.hasOwn(STACKS, kind)) throw new Error(`TEAM_TEST_SERVER is one of ${Object.keys(STACKS).join(', ')}`)
  return STACKS[kind]()
}
