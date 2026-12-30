import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * Updating where electron-updater cannot. An unsigned macOS app is swapped by a small script after it quits (what the
 * app downloads itself carries no quarantine flag, so Gatekeeper does not ask again); a .deb is handed to the system's
 * installer. Both are checked against the sha512 the release lists first. That proves the file is the one the release
 * names, not who made the release: without a signing certificate, whoever can publish a release is trusted.
 */
export const APP_ID = 'dev.agentdeck.app'
export const DOWNLOADS = 'https://github.com/AmitNakash95/agentdeck/releases/download'

export interface ReleaseFile {
  url: string
  sha512: string
}

/** The file of a release for this computer: the zip of this Mac's chip, or the .deb. */
export function pickFile(files: ReleaseFile[], kind: 'mac' | 'deb', arch: string): ReleaseFile | undefined {
  // Only a plain file name: a feed cannot point anywhere else.
  const plain = files.filter((f) => /^[\w.-]+$/.test(f.url) && f.sha512)
  return kind === 'deb' ? plain.find((f) => f.url.endsWith('.deb')) : plain.find((f) => f.url.endsWith('.zip') && f.url.includes(arch))
}

/** The .app a program runs from, when it can be replaced there: not a disk image, not a quarantined copy, writable. */
export function replaceableBundle(exe: string): string | null {
  const bundle = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe)?.[1]
  if (!bundle || bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return null
  try {
    accessSync(dirname(bundle), constants.W_OK)
    accessSync(bundle, constants.W_OK)
    return bundle
  } catch {
    return null
  }
}

/** Downloads one release file into `dir` and keeps it only if its sha512 is the one listed. */
export async function downloadFile(version: string, file: ReleaseFile, dir: string, onPercent: (n: number) => void, get: typeof fetch = fetch): Promise<string> {
  const res = await get(`${DOWNLOADS}/v${encodeURIComponent(version)}/${file.url}`)
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}).`)
  const total = Number(res.headers.get('content-length')) || 0
  const hash = createHash('sha512')
  const chunks: Uint8Array[] = []
  let got = 0
  let shown = -1
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk)
    chunks.push(chunk)
    got += chunk.length
    const percent = total ? Math.floor((got / total) * 100) : 0
    if (percent !== shown) onPercent((shown = percent))
  }
  if (hash.digest('base64') !== file.sha512) throw new Error('sha512 checksum mismatch')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, file.url)
  writeFileSync(path, Buffer.concat(chunks))
  return path
}

/** Unpacks the app from the zip and checks it is an intact AgentDeck. Returns the new .app's path. */
export async function unpackMac(zip: string, exec: typeof run = run): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'agentdeck-update-'))
  try {
    await exec('ditto', ['-x', '-k', zip, dir])
    const bundle = join(dir, 'AgentDeck.app')
    await exec('codesign', ['--verify', '--deep', '--strict', bundle])
    const { stdout } = await exec('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(bundle, 'Contents', 'Info.plist')])
    if (String(stdout).trim() !== APP_ID) throw new Error('The download is not AgentDeck.')
    return bundle
  } catch (e) {
    // Nothing that failed a check stays on this computer.
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

/** Whether an unpacked update is still whole: macOS clears old files out of the temporary folder while it waits. */
export async function stillWhole(bundle: string, exec: typeof run = run): Promise<boolean> {
  return exec('codesign', ['--verify', '--deep', '--strict', bundle]).then(() => true, () => false)
}

/**
 * Waits for the app to quit, puts the new one in its place (the old one back if that fails), and opens it. When it gives
 * up it removes the new app and leaves a line in the note file, which the next start shows (see updateNote).
 */
export const SWAP_SCRIPT = `pid=$ADK_PID; new=$ADK_NEW; app=$ADK_APP; note=$ADK_NOTE; old="$app.previous"
clean() { case "$(dirname "$new")" in */agentdeck-update-*) rm -rf "$(dirname "$new")";; esac; }
fail() { [ -n "$note" ] && printf '%s' "$1" > "$note"; clean; }
i=0
while kill -0 "$pid" 2>/dev/null; do i=$((i+1)); [ $i -gt "\${TRIES:-300}" ] && { fail running; exit 1; }; sleep 0.2; done
rm -rf "$old"
mv "$app" "$old" || { fail replace; "\${OPEN:-open}" "$app"; exit 1; }
if mv "$new" "$app"; then rm -rf "$old"; clean; else rm -rf "$app"; mv "$old" "$app"; fail replace; fi
"\${OPEN:-open}" "$app"
`

export function swapAfterQuit(newBundle: string, bundle: string, note = '', pid = process.pid): void {
  // The paths travel in the environment: nothing of this computer's is part of the command itself.
  const env = { ...process.env, ADK_PID: String(pid), ADK_NEW: newBundle, ADK_APP: bundle, ADK_NOTE: note }
  spawn('/bin/sh', ['-c', SWAP_SCRIPT], { env, detached: true, stdio: 'ignore' }).unref()
}

/** Why the last update was not installed, once; null when it was, or there was none. */
export function updateNote(file: string): string | null {
  let why: string
  try {
    why = readFileSync(file, 'utf8')
    rmSync(file, { force: true })
  } catch {
    return null
  }
  return why === 'running'
    ? 'AgentDeck took too long to quit, so the update was not installed. Try again in Settings → Updates.'
    : 'The new version could not be put in place of the old one, so you still have the old one. Try again in Settings → Updates, or download it from the release page.'
}
