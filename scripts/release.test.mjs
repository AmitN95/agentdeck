// Checks what is released and deployed: which server files go into the app, that the Docker server gets its settings and
// all its modules, and that running a deploy script again updates the same server. Run with: npm run test:release
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { previous } from '../deploy/previous.mjs'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')
const tracked = (dir) => execFileSync('git', ['ls-files', '--', dir], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
const temp = mkdtempSync(join(tmpdir(), 'agentdeck-release-'))
after(() => rmSync(temp, { recursive: true, force: true }))

test('the app carries every server file, and no secret or database backup left beside them', async () => {
  const { FileMatcher, copyFiles } = require('app-builder-lib/out/fileMatcher')
  const from = join(temp, 'kit-from')
  const to = join(temp, 'kit-to')
  const files = tracked('server').filter((f) => existsSync(join(root, f)))
  for (const f of files) cpSync(join(root, f), join(from, f.slice('server/'.length)))
  const mine = ['.env', '.env.local', '.env.bak', 'agentdeck-team-20261229.sql', 'agentdeck-team-20261229.sql.part', 'before.sql', 'backup.sql.gz', 'notes.txt']
  for (const f of mine) writeFileSync(join(from, f), 'secret')
  mkdirSync(join(from, 'node_modules/pg'), { recursive: true })
  writeFileSync(join(from, 'node_modules/pg/index.js'), '')
  const { filter } = JSON.parse(read('package.json')).build.extraResources.find((r) => r.to === 'kit/server')
  await copyFiles([new FileMatcher(from, to, (s) => s, filter)], null)
  const packed = readdirSync(to, { recursive: true }).filter((f) => statSync(join(to, f)).isFile()).map((f) => f.replaceAll('\\', '/'))
  assert.deepEqual(packed.sort(), files.map((f) => f.slice('server/'.length)).sort())
})

test('Docker Compose passes on every setting the server reads', () => {
  const used = new Set()
  for (const f of ['index', 'sessions', 'sso', 'slack']) {
    const code = read(`server/${f}.mjs`)
    for (const m of code.matchAll(/\benv\.([A-Z][A-Z_]+)/g)) used.add(m[1])
    for (const m of code.matchAll(/\{([^{}]+)\} = (?:process\.)?env\b/g)) for (const n of m[1].matchAll(/\b[A-Z][A-Z_]+\b/g)) used.add(n[0])
  }
  // The database is the container beside it, reached on Docker's own network: it has no certificate to check.
  // AGENTDECK_KIND names a cloud.
  for (const n of ['DATABASE_SSL', 'DATABASE_CA', 'AGENTDECK_KIND']) used.delete(n)
  assert.ok(used.has('TRUSTED_PROXIES') && used.has('DATABASE_URL') && used.has('SLACK_WEBHOOK_URL'))
  const compose = read('server/docker-compose.yml')
  assert.deepEqual([...used].filter((n) => !new RegExp(`^      ${n}: `, 'm').test(compose)), [])
  // Set but empty would mean a pool of no connections.
  assert.match(compose, /DATABASE_POOL: \$\{DATABASE_POOL:-[1-9]\d*\}/)
})

test('the server image holds every module the server imports', () => {
  const copied = read('server/Dockerfile').split('\n').find((l) => l.startsWith('COPY package.json index.mjs')).split(/\s+/)
  for (const f of copied.filter((n) => n.endsWith('.mjs')))
    for (const m of read(`server/${f}`).matchAll(/(?:from|import\()\s*'\.\/([\w-]+\.mjs)'/g)) assert.ok(copied.includes(m[1]), `${f} imports ${m[1]}, which the image does not hold`)
})

test('files that pages and workflows name exist, with the same upper and lower case', () => {
  const files = new Set(tracked('.'))
  for (const m of read('site/index.html').matchAll(/<source src="([^"]+)"/g)) assert.ok(files.has(`site/${m[1]}`), m[1])
  for (const w of [...files].filter((f) => f.startsWith('.github/workflows/')))
    for (const m of read(w).matchAll(/\bdocs\/[\w.-]+\.md\b/g)) assert.ok(files.has(m[0]), `${w}: ${m[0]}`)
})

test('the changelog tells D1 hosts about the newest migration', () => {
  const newest = readdirSync(join(root, 'server/migrations/d1')).filter((f) => /^\d{4}_/.test(f)).sort().at(-1).slice(0, 4)
  assert.match(read('CHANGELOG.md'), new RegExp(`^- \\*\\*D1 hosts\\*\\*.*\\b${newest}\\b`, 'm'))
})

const awsState = (region, team) => ({
  outputs: { registry: { value: `123456789012.dkr.ecr.${region}.amazonaws.com/agentdeck-server` } },
  resources: [{ mode: 'managed', type: 'aws_ecs_task_definition', instances: [{ attributes: { container_definitions: JSON.stringify([{ environment: [{ name: 'PORT', value: '8787' }, { name: 'TEAM_NAME', value: team }] }]) } }] }]
})
const gcpState = (project, region, team) => ({
  outputs: { registry: { value: `${region}-docker.pkg.dev/${project}/agentdeck` } },
  resources: [{ mode: 'managed', type: 'google_cloud_run_v2_service', instances: [{ attributes: { template: [{ containers: [{ env: [{ name: 'TEAM_NAME', value: team }] }] }] } }] }]
})

test('an earlier deploy is read from its Terraform state', () => {
  assert.deepEqual(previous(awsState('us-east-1', 'Acme')), { project: '', region: 'us-east-1', team: 'Acme' })
  assert.deepEqual(previous(gcpState('acme-1', 'us-central1', 'Acme')), { project: 'acme-1', region: 'us-central1', team: 'Acme' })
  // Stopped after the registry, and after `terraform destroy`.
  assert.deepEqual(previous({ outputs: awsState('us-east-1', '').outputs, resources: [] }), { project: '', region: 'us-east-1', team: '' })
  assert.deepEqual(previous({ outputs: {}, resources: [] }), { project: '', region: '', team: '' })
})

/** Runs a copy of a deploy script with stand-ins for every tool that would reach a cloud. Returns what they were given. */
function deploy(cloud, args, { state, files = {}, tools = {} } = {}) {
  const dir = mkdtempSync(join(temp, `${cloud}-`))
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  cpSync(join(root, 'deploy'), join(dir, 'deploy'), { recursive: true, filter: (f) => !/tfstate|\.terraform$|\.railway-team/.test(f) })
  mkdirSync(join(dir, 'server'))
  const here = join(dir, 'deploy', cloud)
  if (state) writeFileSync(join(here, 'terraform.tfstate'), JSON.stringify(state))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(here, name), text)
  const log = join(dir, 'calls.log')
  writeFileSync(log, '')
  const answers = {
    terraform: 'case "$*" in *registry*) echo 1.dkr.ecr.x.amazonaws.com/s ;; *url*) echo https://team.example ;; *team_token*) echo the-admin-token-0123 ;; esac',
    railway: `case "$*" in "variable set --help") echo --stdin ;; *--stdin*) printf 'stdin %s\\n' "$(cat)" >> "$CALLS" ;; domain*) echo https://x.up.railway.app ;; esac`,
    docker: 'case "$1" in login) cat >/dev/null ;; esac',
    aws: ':', gcloud: ':', curl: ':',
    ...tools
  }
  for (const [name, body] of Object.entries(answers)) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "$CALLS"\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const out = spawnSync('bash', [join(here, 'deploy.sh'), ...args], { env: { ...process.env, HISTORY_DAYS: '', CALLS: log, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', timeout: 60_000 })
  const code = /adk1_([\w-]+)/.exec(out.stdout)?.[1]
  return { status: out.status, stderr: out.stderr, calls: readFileSync(log, 'utf8'), here, invite: code && JSON.parse(Buffer.from(code, 'base64url')) }
}
const posix = { skip: process.platform === 'win32' && 'the deploy scripts are bash' }

test('a second AWS deploy keeps the region and the team name', posix, () => {
  const again = deploy('aws', [], { state: awsState('us-east-1', 'Acme & Co') })
  assert.equal(again.status, 0, again.stderr)
  assert.match(again.calls, /terraform apply .*region=us-east-1 .*team_name=Acme & Co /)
  assert.doesNotMatch(again.calls, /eu-central-1|AgentDeck team/)
  assert.deepEqual(again.invite, { u: 'https://team.example', t: 'the-admin-token-0123', k: 'aws', n: 'Acme & Co' })

  const elsewhere = deploy('aws', ['eu-west-1'], { state: awsState('us-east-1', 'Acme') })
  assert.equal(elsewhere.status, 1)
  assert.match(elsewhere.stderr, /in region us-east-1, not eu-west-1\. Nothing was changed/)
  assert.doesNotMatch(elsewhere.calls, /terraform/)

  assert.match(deploy('aws', []).calls, /region=eu-central-1 .*team_name=AgentDeck team /)
  assert.match(deploy('aws', ['us-east-1', 'New name'], { state: awsState('us-east-1', 'Acme') }).calls, /team_name=New name /)
})

test('a second Google Cloud deploy keeps the project, region and team name, and leaves secrets behind', posix, () => {
  const again = deploy('gcp', [], { state: gcpState('acme-1', 'us-central1', 'Acme') })
  assert.equal(again.status, 0, again.stderr)
  assert.match(again.calls, /terraform apply .*project=acme-1 .*region=us-central1 .*team_name=Acme /)
  assert.match(again.calls, /gcloud builds submit .*--ignore-file \/.*\/server\/\.dockerignore .*--tag \S+\/server:\S+-\d{10}\n/)
  assert.equal(deploy('gcp', ['other'], { state: gcpState('acme-1', 'us-central1', 'Acme') }).status, 1)
  assert.match(deploy('gcp', []).stderr, /usage/)
  const ignored = read('server/.dockerignore').split('\n')
  for (const line of ['.env', '.env.*', '*.sql*', '!schema.sql']) assert.ok(ignored.includes(line), line)
})

test('a second Railway deploy keeps the team name, and the admin token is never a command argument', posix, () => {
  const first = deploy('railway', [`Dana's "team"`])
  assert.equal(first.status, 0, first.stderr)
  const kept = readFileSync(join(first.here, '.railway-team'), 'utf8')
  assert.equal(statSync(join(first.here, '.railway-team')).mode & 0o777, 0o600)
  const token = /^TEAM_TOKEN=(\w{48})$/m.exec(kept)[1]
  assert.ok(first.calls.includes(`stdin ${token}\n`))
  assert.doesNotMatch(first.calls.replace(/^stdin .*$/gm, ''), new RegExp(token))

  const again = deploy('railway', [], { files: { '.railway-team': kept } })
  assert.match(again.calls, /TEAM_NAME=Dana's "team"/)
  assert.equal(again.invite.t, token)
  // Kept by a version that saved the token only: Railway's own value stays.
  const old = deploy('railway', [], { files: { '.railway-team': 'TEAM_TOKEN=0123456789abcdef\n' } })
  assert.equal(old.status, 0, old.stderr)
  assert.doesNotMatch(old.calls, /TEAM_NAME/)
})

test('a Railway CLI whose long help names --stdin first is not called too old, and one without it is', posix, () => {
  const help = (first) => ({ tools: { railway: `case "$*" in "variable set --help") echo "${first}"; i=0; while [ $i -lt 20000 ]; do echo "more help text"; i=$((i+1)); done ;; *--stdin*) cat >/dev/null ;; domain*) echo https://x.up.railway.app ;; esac` } })
  const now = deploy('railway', [], help('--stdin'))
  assert.equal(now.status, 0, now.stderr)
  const old = deploy('railway', [], help('--set'))
  assert.equal(old.status, 1)
  assert.match(old.stderr, /too old/)
})

test('upgrade.sh leaves a repository around it alone, and says when nothing got newer', posix, () => {
  const home = mkdtempSync(join(temp, 'home-'))
  const kit = join(home, '.agentdeck/kit/server')
  const bin = join(home, 'bin')
  mkdirSync(kit, { recursive: true })
  mkdirSync(bin)
  cpSync(join(root, 'server/upgrade.sh'), join(kit, 'upgrade.sh'))
  writeFileSync(join(kit, 'backup.sh'), '#!/bin/sh\n', { mode: 0o755 })
  writeFileSync(join(kit, '.env'), 'TEAM_TOKEN=x\n')
  execFileSync('git', ['init', '--quiet', home])
  const git = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n[ "$1" = pull ] && echo PULLED && exit 0\nexec "${git}" "$@"\n`, { mode: 0o755 })
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\ncase "$*" in *" exec "*) echo 0.17.2 ;; *"ps -q"*) echo container ;; inspect*) echo image ;; esac\n', { mode: 0o755 })
  const run = (version) => {
    writeFileSync(join(kit, 'package.json'), `{\n  "name": "agentdeck-server",\n  "version": "${version}",\n  "private": true\n}\n`)
    const out = spawnSync('bash', [join(kit, 'upgrade.sh')], { env: { ...process.env, HOME: home, AGENTDECK_PROJECT: '', PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', timeout: 60_000 })
    assert.equal(out.status, 0, out.stderr)
    assert.doesNotMatch(out.stdout, /PULLED/)
    return out.stdout + out.stderr
  }
  const same = run('0.17.2')
  assert.match(same, /Still on version 0\.17\.2/)
  assert.doesNotMatch(same, /Updated to/)
  assert.match(run('0.18.0'), /Updated to 0\.18\.0/)
})

test('the .deb declares the libraries a minimal Ubuntu does not have', () => {
  const { depends } = JSON.parse(read('package.json')).build.deb
  // Electron does not start without these, and electron-builder's own list leaves them out.
  // The new name first: on Ubuntu 24.04 apt takes the old one from another package, which has no sound (liboss4-salsa-asound2).
  for (const library of ['libasound2t64 | libasound2', 'libgbm1', 'libgtk-3-0', 'libnss3']) assert.ok(depends.includes(library), library)
})
