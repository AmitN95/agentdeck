// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'
import './test/dom'

describe('ticket markdown', () => {
  it('reads headings, lists, checkboxes, tables, code and links', () => {
    const { container: c } = render(
      <Markdown text={'## Goal\nShip **it** with `npm test`\\.\n\n- [x] done\n- [ ] todo\n  1. nested\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\n**raw**\n```\nsee https://linear.app/x.'} />
    )
    expect(c.querySelector('h4')!.textContent).toBe('Goal')
    expect(c.querySelector('p')!.textContent).toBe('Ship it with npm test.')
    expect([...c.querySelectorAll('input')].map((x) => x.checked)).toEqual([true, false])
    expect(c.querySelectorAll('li')).toHaveLength(3)
    expect(c.querySelector('td')!.textContent).toBe('1')
    expect(c.querySelector('pre')!.textContent).toBe('**raw**')
    expect(c.querySelector('a')!.getAttribute('href')).toBe('https://linear.app/x')
  })

  it('leaves out template comments, and shows one that never closes', () => {
    const { container: c } = render(<Markdown text={'a <!-- hidden\n--> b <!-- open'} />)
    expect(c.textContent).toBe('a  b <!-- open')
  })

  it('never reads a ticket as HTML, and follows web links only', () => {
    const { container: c } = render(<Markdown text={'<img src=x onerror=alert(1)> [run](javascript:alert(1)) [f](file:///etc/passwd)'} />)
    expect(c.querySelector('img, a')).toBeNull()
    expect(c.textContent).toContain('<img')
  })
})
