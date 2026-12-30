import { expect, it } from 'vitest'
import { plainError } from './ipc-error'

it('gives the reason alone, whatever kind of error it was', () => {
  expect(plainError(new Error("Error invoking remote method 'team:join': Error: This code is damaged"))).toBe('This code is damaged')
  expect(plainError(new Error("Error invoking remote method 'x': TypeError: no"))).toBe('no')
  expect(plainError(new Error('Error: kept as it is'))).toBe('Error: kept as it is')
  expect(plainError('text')).toBe('text')
  expect(plainError(null)).toBe('null')
})
