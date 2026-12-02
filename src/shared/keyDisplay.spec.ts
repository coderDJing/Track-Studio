import { describe, expect, it } from 'vitest'
import { getTransposedKey } from './keyDisplay'

describe('getTransposedKey', () => {
  it('transposes the root chromatically and preserves major/minor and display notation', () => {
    expect(getTransposedKey('Cm', -1, 'Classic')).toBe('Bm')
    expect(getTransposedKey('5A', -1, 'Camelot')).toBe('10A')
    expect(getTransposedKey('Db', 12, 'Classic')).toBe('Db')
    expect(getTransposedKey('8B', 0, 'Classic')).toBe('C')
    expect(getTransposedKey('C', 2, 'Camelot')).toBe('10B')
    expect(getTransposedKey('o', -2, 'Classic')).toBe('')
  })
})
