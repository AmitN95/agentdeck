import { app } from 'electron'
import { join } from 'node:path'
import { refreshExistingKit, refreshKit } from './kit-copy'
import { HOME } from './store'

/**
 * Folder with the team server, deploy scripts and Supabase schema. In development that is the project itself. An
 * installed app ships them read-only in its resources, so they are copied to ~/.agentdeck/kit (once per version),
 * where Docker Compose and Terraform can write their files next to them. The server's .env survives updates.
 */
export function kitDir(): string {
  if (!app.isPackaged) return app.getAppPath()
  refreshKit(shipped(), KIT, app.getVersion())
  return KIT
}

const KIT = join(HOME, 'kit')
const shipped = () => join(process.resourcesPath, 'kit')

/** On start: a copy from an older version of the app is renewed. Nothing is copied for someone who never used it. */
export function renewKit(): void {
  if (app.isPackaged) refreshExistingKit(shipped(), KIT, app.getVersion())
}

/** The app icon, for window icons on Windows and Linux and the Dock in development. */
export function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'build', 'icon.png')
}
