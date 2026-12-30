import { chmodSync, constants, lstatSync, readdirSync, rmSync, statSync } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, open, readdir, readlink, symlink, utimes } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

/**
 * Moving a folder to another disk, which a rename cannot do: copied, compared with the original, and only then may the
 * original go.
 */

/** Sockets and pipes hold no data, and cannot be copied. */
const holds = (e: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }) => e.isFile() || e.isDirectory() || e.isSymbolicLink()

const inside = async (dir: string): Promise<string[]> => (await readdir(dir, { withFileTypes: true })).filter(holds).map((e) => e.name)

/** What Windows needs to be told of a link. A junction needs no special right there, and always has a whole path. */
function linkType(path: string, target: string): 'junction' | 'dir' | 'file' {
  try {
    if (statSync(path).isDirectory()) return isAbsolute(target) ? 'junction' : 'dir'
  } catch {
    /* it leads nowhere */
  }
  return 'file'
}

async function copy(from: string, to: string): Promise<void> {
  const st = await lstat(from)
  if (st.isSymbolicLink()) {
    const target = await readlink(from)
    return symlink(target, to, linkType(from, target))
  }
  if (st.isDirectory()) {
    // Never into one that is there: on a disk that ignores capitals, two folders would become one.
    await mkdir(to, { mode: 0o700 })
    for (const name of await inside(from)) await copy(join(from, name), join(to, name))
  } else await copyFile(from, to, constants.COPYFILE_EXCL)
  await utimes(to, st.atime, st.mtime).catch(() => undefined) // a read-only file on Windows
  await chmod(to, st.mode & 0o7777)
}

const CHUNK = 1 << 20

async function sameBytes(a: string, b: string): Promise<boolean> {
  const one = await open(a)
  try {
    const two = await open(b)
    try {
      const [x, y] = [Buffer.alloc(CHUNK), Buffer.alloc(CHUNK)]
      for (let at = 0; ; ) {
        const [m, n] = [(await one.read(x, 0, CHUNK, at)).bytesRead, (await two.read(y, 0, CHUNK, at)).bytesRead]
        if (m !== n || !x.subarray(0, m).equals(y.subarray(0, n))) return false
        if (!m) return true
        at += m
      }
    } finally {
      await two.close()
    }
  } finally {
    await one.close()
  }
}

/** Throws, naming the first thing that is not the same in both. */
async function compare(from: string, to: string): Promise<void> {
  const [a, b] = [await lstat(from), await lstat(to)]
  const differs = () => new Error(`${from} is not the same in the copy`)
  if (a.isSymbolicLink()) {
    if (!b.isSymbolicLink() || (process.platform !== 'win32' && (await readlink(from)) !== (await readlink(to)))) throw differs()
  } else if (a.isDirectory()) {
    if (!b.isDirectory()) throw differs()
    const names = await inside(from)
    if (names.length !== (await inside(to)).length) throw differs()
    for (const name of names) await compare(join(from, name), join(to, name))
  } else if (!b.isFile() || a.size !== b.size || (a.mode & 0o777) !== (b.mode & 0o777) || !(await sameBytes(from, to))) throw differs()
}

/** Removes a folder, also one with read-only folders in it. Links are removed, never followed. */
export function removeWhole(path: string): void {
  const open = (dir: string) => {
    chmodSync(dir, 0o700)
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) open(join(dir, e.name))
  }
  if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) open(path)
  rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}

/** Copies a folder to a new place, links as they are, and checks the copy. When it fails, the copy goes and `from` is untouched. */
export async function copyWhole(from: string, to: string): Promise<void> {
  try {
    await copy(from, to)
    await compare(from, to)
  } catch (e) {
    removeWhole(to)
    throw new Error(`The folder could not be copied to ${to}, so it was left where it is. ${(e as Error).message}`)
  }
}
