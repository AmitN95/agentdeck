// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SkillsView, TeamSkill } from '../../shared/types'
import { TeamSkills } from './Skills'
import { stubApi } from './test/dom'

const skill = (name: string): TeamSkill => ({ id: name, name, description: `About ${name}`, status: 'proposed', author: 'dana', mine: false, files: [] }) as unknown as TeamSkill
const view = (...names: string[]): SkillsView => ({ local: [], teams: [{ teamId: 't', teamName: 'Acme', supported: true, admin: true, skills: names.map(skill) }] })

describe('Team skills while open', () => {
  it('shows a skill proposed meanwhile, after the ones already there', async () => {
    vi.useFakeTimers()
    try {
      let now = view('first')
      stubApi({ skills: () => Promise.resolve(now) })
      render(<TeamSkills />)
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      now = view('second', 'first')
      await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)))
      expect(screen.getAllByText(/^(first|second)$/).map((e) => e.textContent)).toEqual(['first', 'second'])
    } finally {
      vi.useRealTimers()
    }
  })
})
