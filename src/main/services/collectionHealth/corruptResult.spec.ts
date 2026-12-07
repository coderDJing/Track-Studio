import { describe, expect, it } from 'vitest'
import { buildCorruptCheckResult } from './corruptResult'
import { ignoreKey } from './store'
import { trackRuntimeKey } from './fastChecks'
import type { LibraryTrack } from './libraryTracks'

const track = (fileName: string): LibraryTrack => ({
  listRoot: '/library',
  filePath: fileName,
  absFilePath: `/library/${fileName}`,
  fileName,
  title: fileName,
  artist: 'A',
  album: 'Alb',
  duration: '3:00',
  bitrate: 320,
  size: 1000,
  mtimeMs: 1,
  songListName: 'List',
  songListPath: 'List',
  songListUuid: 'u1'
})

describe('buildCorruptCheckResult', () => {
  it('skips healthy tracks and keeps ignored hits out of the active list', () => {
    const healthy = track('ok.flac')
    const broken = track('bad.flac')
    const muted = track('skip.flac')
    const integrityByRuntimeKey = new Map([
      [trackRuntimeKey(healthy), { ok: true }],
      [trackRuntimeKey(broken), { ok: false, reason: 'truncated' as const }],
      [trackRuntimeKey(muted), { ok: false, reason: 'empty' as const }]
    ])
    const ignoredKeys = new Set([ignoreKey(muted.listRoot, muted.filePath, 'corrupt')])
    const result = buildCorruptCheckResult({
      tracks: [healthy, broken, muted],
      integrityByRuntimeKey,
      ignoredKeys,
      status: 'working'
    })
    expect(result.status).toBe('ready')
    expect(result.hitCount).toBe(1)
    expect(result.trackHits.map((hit) => hit.fileName)).toEqual(['bad.flac'])
    expect(result.trackHits[0]?.corruptReason).toBe('truncated')
    expect(result.ignoredCount).toBe(1)
    expect(result.ignoredTracks.map((hit) => hit.fileName)).toEqual(['skip.flac'])
    expect(result.done).toBe(3)
    expect(result.total).toBe(3)
  })

  it('stays working while some tracks are still unchecked', () => {
    const one = track('one.mp3')
    const two = track('two.mp3')
    const result = buildCorruptCheckResult({
      tracks: [one, two],
      integrityByRuntimeKey: new Map([[trackRuntimeKey(one), { ok: false, reason: 'badHeader' }]]),
      ignoredKeys: new Set(),
      status: 'working'
    })
    expect(result.status).toBe('working')
    expect(result.done).toBe(1)
    expect(result.total).toBe(2)
    expect(result.hitCount).toBe(1)
  })
})
