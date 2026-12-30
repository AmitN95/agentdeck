// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types'
import { stubApi } from './test/dom'

const apiBase = () => ({
  settings: vi.fn(() => Promise.resolve({ settings: DEFAULT_SETTINGS, login: { supported: true } })),
  updateStatus: vi.fn(() => Promise.resolve({ mode: 'off', state: 'idle', current: '0.1.0' })),
  onUpdate: vi.fn(() => () => {}),
  linearStatus: vi.fn(() => Promise.resolve({ connected: false }))
})

let SettingsDialog: typeof import('./SettingsDialog').SettingsDialog
beforeEach(async () => {
  // The dialog reads window.api.platform when its module loads.
  stubApi(apiBase())
  ;({ SettingsDialog } = await import('./SettingsDialog'))
})

const open = (patch: Partial<Settings> = {}, api: Record<string, unknown> = {}) => {
  const calls = stubApi({ ...apiBase(), ...api })
  const onClose = vi.fn()
  render(<SettingsDialog settings={{ ...DEFAULT_SETTINGS, ...patch }} onClose={onClose} />)
  return { calls, onClose }
}
const tab = (name: string) => screen.getByRole('tab', { name })
const openUpdates = (...args: Parameters<typeof open>) => {
  const made = open(...args)
  fireEvent.click(tab('Updates'))
  return made
}

describe('Settings dialog', () => {
  it('has seven tabs and starts on General', () => {
    open()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['General', 'Notifications', 'Connections', 'Backup & recovery', 'Appearance', 'Accessibility', 'Updates'])
    expect(tab('General').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('tab-general')
  })

  it('saves the swarm limits, never below zero', () => {
    const settingsSet = vi.fn(() => Promise.resolve())
    open({}, { setSettings: settingsSet, saveSettings: settingsSet })
    for (const name of ['Swarm time limit (minutes)', 'Swarm token limit']) {
      const box = screen.getByLabelText(name, { selector: 'input' })
      fireEvent.change(box, { target: { value: '-5' } })
      fireEvent.blur(box)
      expect((box as HTMLInputElement).value).toBe('0')
    }
    expect(settingsSet).toHaveBeenCalledWith({ swarmMinutes: 0 })
    expect(settingsSet).toHaveBeenCalledWith({ swarmTokens: 0 })
  })

  it('shows each tab on its own and only that one is selected', async () => {
    open()
    const heading: Record<string, RegExp> = {
      General: /Open at login/,
      Notifications: /A session needs you/,
      Appearance: /Theme/,
      Accessibility: /Reduce motion/
    }
    for (const [name, text] of Object.entries(heading)) {
      await userEvent.click(tab(name))
      expect(within(screen.getByRole('tabpanel')).getAllByText(text).length).toBeGreaterThan(0)
      expect(screen.getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1)
    }
    await userEvent.click(tab('Connections'))
    expect(screen.getByRole('tabpanel').textContent).toBeTruthy()
    await userEvent.click(tab('Backup & recovery'))
    expect(screen.getByRole('tabpanel').textContent).toMatch(/backup/i)
  })

  it('keeps Appearance and Accessibility apart (accessibility has its own tab)', async () => {
    open()
    await userEvent.click(tab('Appearance'))
    expect(screen.queryByText('Reduce motion')).toBeNull()
    await userEvent.click(tab('Accessibility'))
    expect(screen.queryByText('Theme')).toBeNull()
    expect(screen.getByText('Increase contrast')).toBeTruthy()
  })

  describe('style', () => {
    it('offers Glass and the four quiet solid styles, with the current one selected', async () => {
      open({ look: 'slate' })
      await userEvent.click(tab('Appearance'))
      const radios = within(screen.getByRole('radiogroup', { name: 'Style' })).getAllByRole('radio')
      expect(radios.map((r) => r.textContent)).toEqual(['Glass', 'Graphite', 'Slate', 'Sage', 'Sand'])
      expect(radios.filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent)).toEqual(['Slate'])
    })

    it.each([
      ['Graphite', 'graphite'],
      ['Sage', 'sage'],
      ['Sand', 'sand'],
      ['Glass', 'glass']
    ])('choosing %s saves look=%s', async (label, look) => {
      const { calls } = open({ look: 'slate' })
      await userEvent.click(tab('Appearance'))
      await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Style' })).getByRole('radio', { name: label }))
      expect(calls.setSettings).toHaveBeenCalledWith({ look })
    })

    it('saves the theme and text size choices too', async () => {
      const { calls } = open()
      await userEvent.click(tab('Appearance'))
      await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Theme' })).getByRole('radio', { name: 'Dark' }))
      await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Text size' })).getByRole('radio', { name: 'Larger' }))
      expect(calls.setSettings).toHaveBeenCalledWith({ theme: 'dark' })
      expect(calls.setSettings).toHaveBeenCalledWith({ textSize: 'larger' })
    })
  })

  it('accessibility switches map to their settings, on and off', async () => {
    const { calls } = open({ reduceMotion: 'on', contrast: 'system', focusRings: false })
    await userEvent.click(tab('Accessibility'))
    const sw = (name: RegExp) => screen.getByRole('switch', { name }) as HTMLInputElement
    expect(sw(/Reduce motion/).checked).toBe(true)
    expect(sw(/Increase contrast/).checked).toBe(false)
    await userEvent.click(sw(/Reduce motion/))
    await userEvent.click(sw(/Increase contrast/))
    await userEvent.click(sw(/focus rings/))
    expect(calls.setSettings).toHaveBeenCalledWith({ reduceMotion: 'system' })
    expect(calls.setSettings).toHaveBeenCalledWith({ contrast: 'more' })
    expect(calls.setSettings).toHaveBeenCalledWith({ focusRings: true })
  })

  it('notification switches save one setting each', async () => {
    const { calls } = open()
    await userEvent.click(tab('Notifications'))
    await userEvent.click(screen.getByRole('switch', { name: /A session needs you/ }))
    expect(calls.setSettings).toHaveBeenCalledWith({ notifyWaiting: !DEFAULT_SETTINGS.notifyWaiting })
  })

  it('closes with Done, Escape, or a click outside; a click inside stays open', async () => {
    const { onClose } = open()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    await userEvent.click(document.querySelector('.modal-bg')!)
    expect(onClose).toHaveBeenCalledTimes(3)
    await userEvent.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('a development build says updates are off and cannot be checked', async () => {
    openUpdates()
    expect(await screen.findByText(/Development build: updates are off/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('copies diagnostics for a bug report and says so', async () => {
    const { calls } = openUpdates({}, { diagnostics: vi.fn(() => Promise.resolve('AgentDeck 0.1.0\nTeams: none')) })
    await userEvent.click(await screen.findByRole('button', { name: 'Copy diagnostics' }))
    expect(calls.copy).toHaveBeenCalledWith('AgentDeck 0.1.0\nTeams: none')
    expect(await screen.findByText(/Copied\. Paste it into your issue/)).toBeTruthy()
  })

  it('says why open-at-login is unavailable', async () => {
    open({}, { settings: vi.fn(() => Promise.resolve({ settings: DEFAULT_SETTINGS, login: { supported: false, reason: 'Not supported in an AppImage' } })) })
    expect(await screen.findByText('Not supported in an AppImage')).toBeTruthy()
    expect((screen.getByRole('switch', { name: /Open at login/ }) as HTMLInputElement).disabled).toBe(true)
  })

  it('every switch saves its own setting', async () => {
    const { calls } = open({}, { updateStatus: vi.fn(() => Promise.resolve({ mode: 'auto', state: 'idle', current: '0.1.0' })) })
    const flip = async (name: RegExp, patch: Partial<Settings>) => {
      await userEvent.click(screen.getByRole('switch', { name }))
      expect(calls.setSettings).toHaveBeenCalledWith(patch)
    }
    await flip(/Open at login/, { openAtLogin: !DEFAULT_SETTINGS.openAtLogin })
    await flip(/Show in the menu bar/, { tray: !DEFAULT_SETTINGS.tray })
    await userEvent.click(tab('Notifications'))
    await flip(/A session finished/, { notifyDone: !DEFAULT_SETTINGS.notifyDone })
    await flip(/Team activity and invitations/, { notifyTeam: !DEFAULT_SETTINGS.notifyTeam })
    await flip(/New team lessons/, { notifyLessons: !DEFAULT_SETTINGS.notifyLessons })
    await flip(/Tool ideas/, { notifyTools: !DEFAULT_SETTINGS.notifyTools })
    await userEvent.click(tab('Updates'))
    await screen.findByText(/AgentDeck 0.1.0/)
    await flip(/Check for updates/, { checkUpdates: !DEFAULT_SETTINGS.checkUpdates })
    await flip(/Download and install updates/, { autoUpdate: !DEFAULT_SETTINGS.autoUpdate })
  })

  describe('updates', () => {
    const status = (u: object) => ({ updateStatus: vi.fn(() => Promise.resolve({ current: '0.1.0', ...u })) })
    it.each([
      [{ mode: 'auto', state: 'checking' }, /Checking/],
      [{ mode: 'auto', state: 'downloading', version: '0.2.0', percent: 40 }, /Downloading 0.2.0 \(40%\)/],
      [{ mode: 'auto', state: 'none' }, /latest version/],
      [{ mode: 'auto', state: 'error', error: 'offline' }, /offline/],
      [{ mode: 'manual', state: 'idle' }, /nothing is installed until you say so/],
      [{ mode: 'auto', state: 'idle' }, /download by themselves/]
    ])('says where it stands: %j', async (u, text) => {
      openUpdates({ autoUpdate: true }, status(u))
      expect(await screen.findByText(text)).toBeTruthy()
    })

    it('offers the one button that fits: restart, update or check', async () => {
      const ready = openUpdates({}, { ...status({ mode: 'auto', state: 'ready', version: '0.2.0' }), installUpdate: vi.fn(() => Promise.resolve()) })
      await userEvent.click(await screen.findByRole('button', { name: 'Restart to update' }))
      expect(ready.calls.installUpdate).toHaveBeenCalled()
    })

    it('an available update on a copy that cannot update itself says to download it', async () => {
      openUpdates({}, status({ mode: 'manual', state: 'available', version: '0.2.0' }))
      expect(await screen.findByRole('button', { name: 'Download' })).toBeTruthy()
      expect(screen.getByText(/0.2.0 is out/)).toBeTruthy()
    })

    it('checks now when asked', async () => {
      const checkForUpdates = vi.fn(() => Promise.resolve({ current: '0.1.0', mode: 'auto', state: 'none' }))
      openUpdates({}, { ...status({ mode: 'auto', state: 'idle' }), checkForUpdates })
      await userEvent.click(await screen.findByRole('button', { name: 'Check now' }))
      expect(checkForUpdates).toHaveBeenCalled()
      expect(await screen.findByText(/latest version/)).toBeTruthy()
    })
  })
})

describe('Remote control setting', () => {
  it('saves the default for new sessions', async () => {
    const { calls } = open({}, { setSettings: vi.fn(() => Promise.resolve(DEFAULT_SETTINGS)) })
    await userEvent.click(screen.getByRole('switch', { name: /Remote control for every new session/ }))
    expect(calls.setSettings).toHaveBeenCalledWith({ remoteControlDefault: true })
    await userEvent.click(screen.getByRole('switch', { name: /Lessons in agents started outside AgentDeck/ }))
    expect(calls.setSettings).toHaveBeenCalledWith({ lessonsEverywhere: true })
  })

  it('shows the folder to add to Atomic Chat once the switch is on', async () => {
    const showAtomicPackage = vi.fn()
    open({ lessonsEverywhere: true }, { showAtomicPackage })
    await userEvent.click(screen.getByRole('button', { name: 'Show the folder' }))
    expect(showAtomicPackage).toHaveBeenCalled()
  })
})

describe('Settings: a backup file and a bug report', () => {
  it('opens a backup file in the same window, and Cancel comes back to the settings', async () => {
    const preview = { file: '/b.md', exportedAt: '2026-12-01T00:00:00.000Z', teams: [], tools: 0, skills: [] }
    open({}, { openBackup: vi.fn(() => Promise.resolve(preview)), teams: vi.fn(() => Promise.resolve({ user: 'A', teams: [] })), backupStatus: vi.fn(() => Promise.resolve(null)) })
    fireEvent.click(tab('Backup & recovery'))
    await userEvent.click(await screen.findByRole('button', { name: /^(Import|Restore|Open)/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy()
    expect(tab('Backup & recovery').getAttribute('aria-selected')).toBe('true')
  })

  it('copies diagnostics, says so for a moment, and opens the log folder', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const copy = vi.fn(() => Promise.resolve())
      const { calls } = openUpdates({}, { copy, openLogs: vi.fn(), diagnostics: vi.fn(() => Promise.resolve('AgentDeck 0.18.0')) })
      fireEvent.click(await screen.findByRole('button', { name: 'Copy diagnostics' }))
      expect(await screen.findByText(/Paste it into your issue/)).toBeTruthy()
      expect(copy).toHaveBeenCalledWith('AgentDeck 0.18.0')
      await act(() => vi.advanceTimersByTimeAsync(2600))
      expect(screen.queryByText(/Paste it into your issue/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Open log folder' }))
      expect(calls.openLogs).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
