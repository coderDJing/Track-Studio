import { expect, it } from 'vitest'
import { libraryNodeNameError } from './libraryNodeName'

it.each(['darwin', 'win32'])('rejects hidden, blank and invalid names on %s', (platform) => {
  for (const name of ['.', '..', '.mix', '   ', 'set/name'])
    expect(libraryNodeNameError(name, platform)).toBeTruthy()
  for (const name of ['混音 01', 'Set.2']) expect(libraryNodeNameError(name, platform)).toBe('')
})
it('checks Windows names on Windows only', () => {
  for (const name of ['CON', 'nul.wav', 'COM²', 'LPT1 .set', 'name.', 'name ']) {
    expect(libraryNodeNameError(name, 'Windows')).toBeTruthy()
    expect(libraryNodeNameError(name, 'Mac')).toBe('')
  }
})
