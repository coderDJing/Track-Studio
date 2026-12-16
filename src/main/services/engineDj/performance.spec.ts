import { DatabaseSync } from 'node:sqlite'
import { deflateSync } from 'node:zlib'
import { describe, it, expect } from 'vitest'
import { createSongBeatGridMapV2FromClips } from '../../../shared/songBeatGridMapV2'
import {
  ENGINE_KEYS,
  editPerformance,
  readPerformance,
  replacePerformanceCues,
  unpack
} from './performance'

// Performance fields from a generated 24 s tone, round-tripped through Engine DJ Desktop 5.3.
// The desktop UI showed Hot Cue D and the checked Active Loop in the first saved-loop slot.
const fixture = {
  trackData: 'AAAARHicc3ja0cAAAwJqCUCSzX7Nl2sghv0m/gKQsH1ZQYgDA24AAKnUCQg=',
  beatData:
    'AAAAinicc3ja0cAABI4GagkgmpEBApjm3uice0P024E//yHAGCohbL1RmNvCwFGfAQEYEUywvh33vmLVV2uNUx8DAwC6GiL/',
  quickCues: 'AAAAjnicY2AAAw6G/R8YEAAnh9ctyNtJ4eWqnhfrGxVcHH69WgAS/S9xvIpIA1A4jgxqCSCaESYAADoKF6M=',
  loops:
    'CAAAAAAAAAALRlJLQiBMb29wIEEAAAAAoOoKQQAAAABw1xJBAQH/00mGAAAAAAAAAPC/AAAAAAAA8L8AAAAAAAAAAAAAAAAA8L8AAAAAAADwvwAAAAAAAAAAAAAAAADwvwAAAAAAAPC/AAAAAAAAAAAAAAAAAPC/AAAAAAAA8L8AAAAAAAAAAAAAAAAA8L8AAAAAAADwvwAAAAAAAAAAAAAAAADwvwAAAAAAAPC/AAAAAAAAAAAAAAAAAPC/AAAAAAAA8L8AAAAAAAA='
}

describe('Engine performance format', () => {
  it('addresses native cue and loop banks independently and preserves the default grid', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(
        'CREATE TABLE Track(id INTEGER PRIMARY KEY,isBeatGridLocked INTEGER,isPerfomanceDataOfPackedTrackChanged INTEGER); INSERT INTO Track VALUES(1,0,0); CREATE TABLE PerformanceData(trackId INTEGER PRIMARY KEY,trackData,beatData,quickCues,loops,activeOnLoadLoops)'
      )
      db.prepare('INSERT INTO PerformanceData VALUES(1,?,?,?,?,1)').run(
        ...Object.values(fixture).map((v) => Buffer.from(v, 'base64'))
      )
      const before = readPerformance(db, 'PerformanceData', 1)
      expect(before.hotCues).toMatchObject([{ slot: 3, sec: 2.5, comment: 'FRKB 验证 D' }])
      expect(before.memoryCues).toMatchObject([
        { sec: 3, comment: 'Main Cue' },
        { sec: 5, loopEndSec: 7, activeLoop: true }
      ])
      const main = { kind: 'main' } as const
      const a = { kind: 'saved-loop', slot: 0 } as const
      const b = { kind: 'saved-loop', slot: 1 } as const
      editPerformance(db, 1, { kind: 'add-memory-cue', cue: { sec: 5, engineCue: main } })
      editPerformance(db, 1, {
        kind: 'add-memory-cue',
        newLoop: true,
        cue: { sec: 5, loopEndSec: 7, isLoop: true, activeLoop: true }
      })
      const coincident = readPerformance(db, 'PerformanceData', 1)
      expect(coincident.memoryCues).toMatchObject([
        { sec: 5, engineCue: main },
        { sec: 5, engineCue: a },
        { sec: 5, engineCue: b }
      ])
      expect(() => editPerformance(db, 1, { kind: 'delete-memory-cue', sec: 5 })).toThrow(
        '多个标点'
      )
      const bMoved = { engineCue: b, sec: 5, loopEndSec: 9, isLoop: true }
      editPerformance(db, 1, { kind: 'add-memory-cue', cue: bMoved })
      expect(readPerformance(db, 'PerformanceData', 1).memoryCues).toMatchObject([
        { sec: 5, engineCue: main },
        { sec: 5, loopEndSec: 7, engineCue: a },
        { ...bMoved, activeLoop: true }
      ])
      replacePerformanceCues(db, {
        kind: 'set-cues',
        trackId: 1,
        hotCues: coincident.hotCues!,
        memoryCues: [
          { sec: 3, engineCue: main },
          { sec: 5, loopEndSec: 7, engineCue: a },
          { sec: 11, loopEndSec: 12, engineCue: b }
        ]
      })
      expect(() =>
        editPerformance(db, 1, { kind: 'delete-memory-cue', sec: 5, engineCue: b })
      ).toThrow('已变化')
      editPerformance(db, 1, { kind: 'delete-memory-cue', sec: 5, engineCue: a })
      expect(
        db.prepare('SELECT activeOnLoadLoops FROM PerformanceData').get()?.activeOnLoadLoops
      ).toBe(2)
      editPerformance(db, 1, { kind: 'delete-hot-cue', slot: 3 })
      const after = editPerformance(db, 1, { kind: 'shift-grid', offsetMs: 5 })
      expect(after.hotCues).toEqual([])
      expect(after.memoryCues).toMatchObject([
        { sec: 3, comment: 'Main Cue' },
        { sec: 11, activeLoop: true }
      ])
      expect(
        after.rekordboxGridEntries![5].timeMs - before.rekordboxGridEntries![5].timeMs
      ).toBeCloseTo(5, 6)
      const original = unpack(Buffer.from(fixture.beatData, 'base64'))
      const changed = unpack(db.prepare('SELECT beatData FROM PerformanceData').get()?.beatData)
      const defaultEnd = 25 + 24 * Number(original.readBigInt64BE(17))
      expect(changed.subarray(0, defaultEnd)).toEqual(original.subarray(0, defaultEnd))
      const extension = Buffer.from([0xaa, 0xbb])
      const factoryOnly = Buffer.concat([
        original.subarray(0, defaultEnd),
        Buffer.alloc(8),
        extension
      ])
      factoryOnly[16] = 0
      const length = Buffer.alloc(4)
      length.writeUInt32BE(factoryOnly.length)
      db.prepare('UPDATE PerformanceData SET beatData=? WHERE trackId=1').run(
        Buffer.concat([length, deflateSync(factoryOnly)])
      )
      const factory = readPerformance(db, 'PerformanceData', 1)
      const adjusted = editPerformance(db, 1, { kind: 'shift-grid', offsetMs: 10 })
      expect(
        adjusted.rekordboxGridEntries![5].timeMs - factory.rekordboxGridEntries![5].timeMs
      ).toBeCloseTo(10, 6)
      const initialized = unpack(db.prepare('SELECT beatData FROM PerformanceData').get()?.beatData)
      expect(initialized[16]).toBe(1)
      expect(initialized.subarray(17, defaultEnd)).toEqual(factoryOnly.subarray(17, defaultEnd))
      expect(initialized.subarray(-extension.length)).toEqual(extension)
    } finally {
      db.close()
    }
  })

  it('replaces adjusted grid from FRKB beatGridMap while preserving bank0 and trailing bytes, and writes key', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(
        "CREATE TABLE Track(id INTEGER PRIMARY KEY,bpm INTEGER,bpmAnalyzed REAL,key INTEGER,comment TEXT,isBeatGridLocked INTEGER,isPerfomanceDataOfPackedTrackChanged INTEGER); INSERT INTO Track VALUES(1,120,120,0,'Peak vocal',0,0); CREATE TABLE PerformanceData(trackId INTEGER PRIMARY KEY,trackData,beatData,quickCues,loops,activeOnLoadLoops)"
      )
      const original = unpack(Buffer.from(fixture.beatData, 'base64'))
      const defaultEnd = 25 + 24 * Number(original.readBigInt64BE(17))
      const extension = Buffer.from([0xde, 0xad, 0xbe, 0xef])
      const withExtension = Buffer.concat([original, extension])
      const lenHeader = Buffer.alloc(4)
      lenHeader.writeUInt32BE(withExtension.length)
      db.prepare('INSERT INTO PerformanceData VALUES(1,?,?,?,?,1)').run(
        Buffer.from(fixture.trackData, 'base64'),
        Buffer.concat([lenHeader, deflateSync(withExtension)]),
        Buffer.from(fixture.quickCues, 'base64'),
        Buffer.from(fixture.loops, 'base64')
      )

      const newGrid = createSongBeatGridMapV2FromClips(
        [{ startSec: 0, anchorSec: 0.25, bpm: 128, downbeatBeatOffset: 0 }],
        'analysis',
        { allowSingleClip: true }
      )!
      const replaced = editPerformance(db, 1, { kind: 'replace-grid', beatGridMap: newGrid })
      expect(replaced.rekordboxGridEntries?.[0]?.timeMs).toBeCloseTo(250, 3)
      expect(replaced.rekordboxGridEntries?.[0]?.bpm).toBeCloseTo(128, 3)
      expect(replaced.rekordboxGridEntries?.[0]?.beatNumber).toBe(1)

      const rawAfter = unpack(db.prepare('SELECT beatData FROM PerformanceData').get()?.beatData)
      expect(rawAfter[16]).toBe(1)
      expect(rawAfter.subarray(17, defaultEnd)).toEqual(original.subarray(17, defaultEnd))
      expect(rawAfter.subarray(-extension.length)).toEqual(extension)

      const trackAfterGrid = db
        .prepare(
          'SELECT bpm,bpmAnalyzed,isPerfomanceDataOfPackedTrackChanged AS changed FROM Track WHERE id=1'
        )
        .get()
      expect(trackAfterGrid?.bpm).toBe(128)
      expect(Number(trackAfterGrid?.bpmAnalyzed)).toBeCloseTo(128, 5)
      expect(trackAfterGrid?.changed).toBe(1)

      db.prepare('UPDATE Track SET isBeatGridLocked=1 WHERE id=1').run()
      expect(() => editPerformance(db, 1, { kind: 'replace-grid', beatGridMap: newGrid })).toThrow(
        '锁定'
      )

      editPerformance(db, 1, { kind: 'set-key', key: 'F#m' })
      const expectedIndex = ENGINE_KEYS.indexOf('F#m')
      expect(db.prepare('SELECT key FROM Track WHERE id=1').get()?.key).toBe(expectedIndex)
      const trackDataBytes = unpack(
        db.prepare('SELECT trackData FROM PerformanceData WHERE trackId=1').get()?.trackData
      )
      expect(trackDataBytes.readInt32BE(16)).toBe(expectedIndex)
      expect(() => editPerformance(db, 1, { kind: 'set-key', key: 'invalid' })).toThrow('调性')

      editPerformance(db, 1, { kind: 'set-energy-comment', commentTag: '[E82 D76]' })
      expect(db.prepare('SELECT comment FROM Track WHERE id=1').get()?.comment).toBe(
        '[E82 D76] Peak vocal'
      )
      // 再次写回只更新开头的标签，不重复叠加
      editPerformance(db, 1, { kind: 'set-energy-comment', commentTag: '[E90 D85]' })
      expect(db.prepare('SELECT comment FROM Track WHERE id=1').get()?.comment).toBe(
        '[E90 D85] Peak vocal'
      )
    } finally {
      db.close()
    }
  })
})
