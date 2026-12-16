import { describe, expect, it } from 'vitest'
import {
  defaultScratch,
  readScratch,
  reverseScratchPattern,
  scratchMoves,
  scratchPatterns,
  validScratchPattern
} from './mixtapeScratch'

describe('mixtapeScratch', () => {
  it('validates built-in scratch patterns and rejects malformed strings', () => {
    for (const item of scratchPatterns) {
      expect(validScratchPattern(item.pattern)).toBe(true)
    }
    expect(validScratchPattern('')).toBe(false)
    expect(validScratchPattern('EA..R')).toBe(false)
    expect(validScratchPattern('EA$')).toBe(false)
  })

  it('reverses multi-beat scratch patterns while preserving validity and involution', () => {
    expect(reverseScratchPattern('EA.R<')).toBe('<R.AE')
    expect(reverseScratchPattern('ECGA.GcEa')).toBe('aEcG.AGCE')
    for (const item of scratchPatterns) {
      const reversed = reverseScratchPattern(item.pattern)
      expect(validScratchPattern(reversed)).toBe(true)
      expect(reverseScratchPattern(reversed)).toBe(item.pattern)
      expect(scratchMoves(reversed).length).toBe(scratchMoves(item.pattern).length)
      expect(scratchMoves(reversed).moves.length).toBe(scratchMoves(item.pattern).moves.length)
    }
    expect(reverseScratchPattern('invalid!!')).toBe('invalid!!')
  })

  it('normalizes raw scratch settings with safe defaults', () => {
    expect(readScratch(null)).toEqual(defaultScratch)
    expect(readScratch({ pattern: 'DaDa', easing: 0.4, incoming: true })).toEqual({
      pattern: 'DaDa',
      easing: 0.4,
      incoming: true
    })
  })
})
