// pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/usbCompatibility/assessment.spec.ts
import { it, expect } from 'vitest'
import type { CompatibilityReport } from '@shared/usbCompatibility'
import { evaluate, groupIssues } from './assessment'
function report(): CompatibilityReport {
  return {
    cached: 0,
    cacheAvailable: true,
    fileSystem: 'FAT32',
    catalog: {
      tracks: [
        {
          id: 't',
          title: 'T',
          artist: 'X',
          path: 't.flac',
          entries: {
            deviceLibrary: { trackId: 1, hotCueSlots: [0, 7] },
            oneLibrary: { trackId: 56, hotCueSlots: [0] }
          }
        }
      ],
      libraries: ['deviceLibrary', 'oneLibrary'],
      differences: [],
      errors: [],
      playlists: []
    },
    audio: {
      t: {
        facts: {
          extension: 'flac',
          codec: 'flac',
          container: 'flac',
          channels: 2,
          sampleRate: 44100,
          bitDepth: 16
        }
      }
    }
  }
}
const check = (input: CompatibilityReport, ...ids: string[]) =>
  evaluate(
    input,
    ids.map((id) => ({ id, firmware: '' })),
    'zh',
    new AbortController().signal
  )
it('counts one track once across models, aggregates matching reasons, and reuses a scan for different players', async () => {
  const usb = report()
  const old = await check(usb, 'CDJ-2000NXS', 'CDJ-900NXS')
  expect(old.affected).toBe(1)
  expect(old.rows[0].issues.some((i) => i.category === 'cue' && i.device === 'CDJ-2000NXS')).toBe(
    true
  )
  expect(
    groupIssues(old.rows[0].issues).some((i) => i.models.length === 2 && i.category === 'audio')
  ).toBe(true)
  expect((await check(usb, 'CDJ-2000NXS2', 'OPUS-QUAD')).affected).toBe(0)
})
it('separates global failures from tracks, even when the required library is absent', async () => {
  const usb = report()
  usb.fileSystem = 'NTFS'
  usb.catalog.libraries = ['deviceLibrary']
  delete usb.catalog.tracks[0].entries.oneLibrary
  const result = await check(usb, 'OPUS-QUAD')
  expect(result.global.map((i) => i.category)).toEqual(
    expect.arrayContaining(['filesystem', 'library'])
  )
  expect(result.affected).toBe(0)
})
it('flags a missing library entry for its player only', async () => {
  const usb = report()
  delete usb.catalog.tracks[0].entries.oneLibrary
  const result = await check(usb, 'OPUS-QUAD', 'CDJ-2000NXS2')
  expect(result.rows[0].issues).toMatchObject([{ category: 'library', device: 'OPUS-QUAD' }])
  expect(result.counts.get('CDJ-2000NXS2')).toBe(0)
})
