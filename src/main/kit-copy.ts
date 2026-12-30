import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The team server's files ship inside the app, read-only, and are copied once per version to where Docker and Terraform
 * can write next to them. Files made there (the server's .env, Terraform's state) are kept.
 */
export function refreshKit(from: string, dir: string, version: string): void {
  const stamp = join(dir, '.version')
  let copied = ''
  try {
    copied = readFileSync(stamp, 'utf8')
  } catch {
    /* first run */
  }
  if (copied === version) return
  cpSync(from, dir, { recursive: true, force: true })
  // Last: a copy that was cut short is made again.
  writeFileSync(stamp, version)
}

/** After an update: the copy someone already has is brought up to date, so "update your server" finds the new files. */
export function refreshExistingKit(from: string, dir: string, version: string): boolean {
  if (!existsSync(join(dir, '.version'))) return false
  refreshKit(from, dir, version)
  return true
}
