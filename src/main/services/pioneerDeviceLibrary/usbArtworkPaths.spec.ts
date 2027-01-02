import { describe, expect, it } from 'vitest'
import { isUsbArtworkTarget } from '../../../shared/pioneerUsbCleanup'
import { planUsbArtworkRemoval, usbArtworkPair, usesSharedUsbArtwork } from './usbArtworkPaths'

const folder = '/PIONEER/Artwork/00001/'
const a = folder + 'a1.jpg'
const b = folder + 'b1.jpg'
const c = folder + 'c1.jpg'
const d = folder + 'c2.jpg'

describe('USB artwork ownership', () => {
  it('only continues the shared layout for agreeing, exclusively shared dictionaries', () => {
    expect(usesSharedUsbArtwork([c, d], [d.toUpperCase(), c])).toBe(true)
    expect(usesSharedUsbArtwork([], [])).toBe(false)
    expect(usesSharedUsbArtwork([c], [])).toBe(false)
    expect(usesSharedUsbArtwork([a], [b])).toBe(false)
    expect(usesSharedUsbArtwork([c], [d])).toBe(false)
    expect(usesSharedUsbArtwork([a, c], [a, c])).toBe(false)
    expect(usesSharedUsbArtwork([d, d], [d, d])).toBe(false)
    expect(usesSharedUsbArtwork([c, d], [c, c])).toBe(false)
    expect(usesSharedUsbArtwork([c], [c.replace('00001', '00002')])).toBe(false)
  })

  it('plans both sizes once per explicit path, without inferring other prefixes', () => {
    expect(planUsbArtworkRemoval([a, a.toUpperCase(), b], []).deletable).toEqual([
      ...usbArtworkPair(a),
      ...usbArtworkPair(b)
    ])
    expect(planUsbArtworkRemoval([c, c], []).deletable).toEqual([c, folder + 'c1_m.jpg'])
    expect(planUsbArtworkRemoval([b], []).deletable).toEqual([b, folder + 'b1_m.jpg'])
    expect(isUsbArtworkTarget(c.slice(1))).toBe(true)
  })

  it('retains the pair while either size is still indexed by either library', () => {
    for (const live of [c, folder + 'C1_M.JPG', c.replaceAll('/', '\\')]) {
      expect(planUsbArtworkRemoval([c], [live])).toEqual({ deletable: [], protectedPaths: [c] })
    }
    expect(planUsbArtworkRemoval([c, d], [d]).deletable).toEqual(usbArtworkPair(c))
  })

  it('keeps unfamiliar, unrelated and thumbnail-only references out of the delete list', () => {
    const names = [
      folder + 'd9.jpg',
      folder + 'a2_m.jpg',
      '/Contents/c1.jpg',
      '/PIONEER/custom.jpg'
    ]
    expect(planUsbArtworkRemoval(names, [])).toEqual({ deletable: [], protectedPaths: names })
    expect(() => planUsbArtworkRemoval([folder + '../a1.jpg'], [])).toThrow()
  })
})
