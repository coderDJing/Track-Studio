import { describe, expect, it } from 'vitest'
import {
  compareTrackAttributeForSort,
  formatTrackRatingStars,
  getTrackColorDefinition,
  getTrackColorHex,
  isValidTrackColorId,
  isValidTrackRating,
  mapEngineDjRatingToTrackRating,
  mapTraktorColorToTrackColorId,
  mapTraktorRankingToTrackRating,
  normalizeCustomTrackColorName,
  normalizeTrackColorId,
  normalizeTrackRating,
  parseTrackColorFilter,
  serializeTrackColorFilter,
  toOptionalTrackColorId,
  toOptionalTrackRating,
  toRekordboxXmlColour,
  toRekordboxXmlRating
} from './trackAttributes'

describe('trackAttributes', () => {
  it('normalizes and validates ratings and color IDs', () => {
    expect(isValidTrackRating(0)).toBe(true)
    expect(isValidTrackRating(5)).toBe(true)
    expect(isValidTrackRating(6)).toBe(false)
    expect(isValidTrackRating(2.5)).toBe(false)

    expect(isValidTrackColorId(0)).toBe(true)
    expect(isValidTrackColorId(8)).toBe(true)
    expect(isValidTrackColorId(9)).toBe(false)

    expect(normalizeTrackRating(undefined)).toBe(0)
    expect(normalizeTrackRating('4')).toBe(4)
    expect(normalizeTrackRating(9)).toBe(5)
    expect(toOptionalTrackRating(0)).toBeUndefined()
    expect(toOptionalTrackRating(3)).toBe(3)

    expect(normalizeTrackColorId(undefined)).toBe(0)
    expect(normalizeTrackColorId('6')).toBe(6)
    expect(normalizeTrackColorId(9)).toBe(0)
    expect(toOptionalTrackColorId(0)).toBeUndefined()
    expect(toOptionalTrackColorId(6)).toBe(6)
  })

  it('resolves palette colors, custom color names, and Rekordbox XML attributes', () => {
    expect(getTrackColorDefinition(6)?.key).toBe('aqua')
    expect(getTrackColorHex(4, 'dark')).toBe('#FFD60A')
    expect(getTrackColorHex(4, 'light')).toBe('#C98E00')

    expect(normalizeCustomTrackColorName(2, 'Red')).toBeUndefined()
    expect(normalizeCustomTrackColorName(2, ' peak time ')).toBe('peak time')
    expect(normalizeCustomTrackColorName(0, 'Custom')).toBeUndefined()

    expect(toRekordboxXmlRating(0)).toBeUndefined()
    expect(toRekordboxXmlRating(4)).toBe(204)
    expect(toRekordboxXmlRating(5)).toBe(255)
    expect(toRekordboxXmlColour(0)).toBeUndefined()
    expect(toRekordboxXmlColour(1)).toBe('0xFF007F')
    expect(toRekordboxXmlColour(6)).toBe('0x25FDE9')
    expect(formatTrackRatingStars(3)).toBe('★★★')
  })

  it('maps Traktor and Engine DJ ratings and colors', () => {
    expect(mapTraktorRankingToTrackRating(0)).toBe(0)
    expect(mapTraktorRankingToTrackRating(204)).toBe(4)
    expect(mapTraktorRankingToTrackRating(255)).toBe(5)
    expect(mapTraktorColorToTrackColorId(1)).toBe(2)
    expect(mapTraktorColorToTrackColorId(7)).toBe(1)
    expect(mapTraktorColorToTrackColorId(99)).toBe(0)

    expect(mapEngineDjRatingToTrackRating(0)).toBe(0)
    expect(mapEngineDjRatingToTrackRating(20)).toBe(1)
    expect(mapEngineDjRatingToTrackRating(80)).toBe(4)
    expect(mapEngineDjRatingToTrackRating(100)).toBe(5)
  })

  it('sorts unset rating and color last in both directions and round-trips color filters', () => {
    const ratings = [0, 3, 5, 1, 0]
    expect(
      [...ratings].sort((a, b) => compareTrackAttributeForSort(a, b, 'asc', 'rating'))
    ).toEqual([1, 3, 5, 0, 0])
    expect(
      [...ratings].sort((a, b) => compareTrackAttributeForSort(a, b, 'desc', 'rating'))
    ).toEqual([5, 3, 1, 0, 0])

    const serialized = serializeTrackColorFilter([6, 2, 0, 6, 99])
    expect(serialized).toBe('0,2,6')
    expect(parseTrackColorFilter(serialized)).toEqual([0, 2, 6])
  })
})
