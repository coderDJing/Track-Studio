import { describe, expect, it } from 'vitest'
import {
  pickerFit,
  pickerOrderValue,
  pickerSearchText,
  type MixtapePickerTrack
} from './mixtapePicker'

describe('Mixtape library picker', () => {
  const tail = { bpm: 100, key: '1A' }
  it('requires compatible keys and includes the exact tempo boundaries', () => {
    expect(pickerFit({ bpm: 94, key: '12A' }, tail).fits).toBe(true)
    expect(pickerFit({ bpm: 106, key: '1B' }, tail).fits).toBe(true)
    expect(pickerFit({ bpm: 106.1, key: '1A' }, tail).fits).toBe(false)
    expect(pickerFit({ bpm: 100, key: '6A' }, tail).fits).toBe(false)
    expect(pickerFit(tail).fits).toBe(false)
    expect(pickerFit({ key: '1A' }, tail).fits).toBe(false)
    expect(pickerFit({ bpm: 100 }, tail).fits).toBe(false)
  })
  it('reports signed tempo and separates near matches from strict harmonic fits', () => {
    expect(pickerFit({ bpm: 91, key: '12B' }, tail)).toMatchObject({
      delta: -9,
      harmonic: 0.5,
      fits: false,
      close: true
    })
    expect(pickerFit({ bpm: 90.99, key: '1A' }, tail).close).toBe(false)
    expect(pickerFit({ bpm: 106, key: '3A' }, tail)).toMatchObject({
      delta: 6,
      harmonic: 0.6,
      fits: false,
      close: true
    })
    expect(pickerFit({ bpm: 100, key: '11A' }, tail)).toMatchObject({
      harmonic: 0.4,
      fits: false,
      close: false
    })
    expect(pickerFit({ bpm: 99 }, tail)).toMatchObject({ delta: -1, harmonic: null, close: false })
    expect(pickerFit({ bpm: Infinity, key: '1A' }, tail)).toMatchObject({
      delta: null,
      harmonic: 1,
      close: false
    })
  })
  it('matches accent-insensitive searches and sorts durations chronologically', () => {
    const makeTrack = (duration: string): MixtapePickerTrack => ({
      title: 'Café',
      filePath: '',
      fileName: '',
      artist: '',
      genre: '',
      duration,
      key: '1B',
      playlistId: '',
      playlistPath: ''
    })
    expect(pickerSearchText('CAFÉ')).toBe(pickerSearchText('cafe'))
    expect(pickerOrderValue(makeTrack('1:00:02'), 'duration')).toBe(3602)
    expect(pickerOrderValue(makeTrack('9:50'), 'duration')).toBe(590)
  })
})
