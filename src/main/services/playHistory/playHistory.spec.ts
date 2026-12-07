import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import {
  dateFromUnixSeconds,
  decodeTraktorStartDate,
  mergePlayHistorySessions,
  playHistorySessionKey,
  presentPlayHistoryTrack,
  reliableCalendarDate,
  type PlayHistorySessionDraft,
  type PlayHistoryTrack
} from '../../../shared/playHistory'
import { importIntoPlayHistoryStore } from './store'
import { parseSeratoHistorySession } from './seratoSession'
import { readSeratoSqliteHistory } from './seratoSqlite'
import { parseTraktorHistoryXml } from './traktorHistory'
import { parseRekordboxHistoryRows } from './rekordboxHistory'
import { parsePioneerHistorySessions } from './pioneerHistory'

const MARCH_SECOND = 1709337600
const TRAKTOR_MARCH = (2024 << 16) | (3 << 8) | 2

const chunk = (tag: string, payload: Buffer) => {
  const header = Buffer.alloc(8)
  header.write(tag, 0, 4, 'latin1')
  header.writeUInt32BE(payload.length, 4)
  return Buffer.concat([header, payload])
}

const textField = (id: number, value: string) => {
  const payload = Buffer.from(value, 'latin1')
  const header = Buffer.alloc(8)
  header[3] = id
  header.writeUInt32BE(payload.length, 4)
  return Buffer.concat([header, payload])
}

const numberField = (id: number, value: number) => {
  const payload = Buffer.alloc(4)
  payload.writeUInt32BE(value, 0)
  return chunk(Buffer.from([0, 0, 0, id]).toString('latin1'), payload)
}

const seratoSession = () => {
  const first = chunk(
    'adat',
    Buffer.concat([
      textField(6, 'Midnight'),
      textField(7, 'Ada'),
      textField(2, 'C:/Music/midnight.mp3'),
      numberField(0x35, MARCH_SECOND),
      numberField(0x0f, 128),
      numberField(0x2d, 200)
    ])
  )
  const second = chunk(
    'adat',
    Buffer.concat([
      textField(6, 'Unmatched'),
      textField(7, 'Bea'),
      textField(2, 'D:/Lost/ghost.mp3'),
      numberField(0x35, MARCH_SECOND + 60)
    ])
  )
  return Buffer.concat([
    chunk('vrsn', Buffer.from('1.0/Serato ScratchLive Session', 'latin1')),
    chunk('oent', first),
    chunk('oent', second)
  ])
}

const traktorHistory = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19">
  <COLLECTION ENTRIES="1">
    <ENTRY TITLE="Night" ARTIST="Bea">
      <LOCATION VOLUME="C:" DIR="/:Music/:" FILE="night.mp3"></LOCATION>
      <ALBUM TITLE="Set"></ALBUM>
      <INFO GENRE="House" PLAYTIME="180"></INFO>
      <TEMPO BPM="126.50"></TEMPO>
      <MUSICAL_KEY VALUE="Am"></MUSICAL_KEY>
    </ENTRY>
  </COLLECTION>
  <PLAYLISTS>
    <NODE TYPE="FOLDER" NAME="$ROOT">
      <SUBNODES COUNT="1">
        <NODE TYPE="PLAYLIST" NAME="History">
          <PLAYLIST ENTRIES="2" TYPE="LIST">
            <ENTRY>
              <PRIMARYKEY TYPE="TRACK" KEY="C:/:Music/:night.mp3"></PRIMARYKEY>
              <EXTENDEDDATA EXTENDEDTYPE="HistoryData" STARTDATE="${TRAKTOR_MARCH}" STARTTIME="3600"></EXTENDEDDATA>
            </ENTRY>
            <ENTRY>
              <PRIMARYKEY TYPE="TRACK" KEY="E:/:Sets/:Lost.mp3"></PRIMARYKEY>
              <EXTENDEDDATA EXTENDEDTYPE="HistoryData" STARTDATE="${TRAKTOR_MARCH}" STARTTIME="4000"></EXTENDEDDATA>
            </ENTRY>
          </PLAYLIST>
        </NODE>
      </SUBNODES>
    </NODE>
  </PLAYLISTS>
</NML>`

const draft = (
  sourceKind: PlayHistorySessionDraft['sourceKind'],
  session: { sessionId: string; name: string; playedOn: string | null; tracks: PlayHistoryTrack[] }
): PlayHistorySessionDraft => ({
  sourceKind,
  sourceId: `${sourceKind}:library`,
  ...session
})

const expectSnapshot = async (session: PlayHistorySessionDraft, libraryTitle: string) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'play-history-'))
  const filePath = path.join(directory, 'play-history.json')
  const first = await importIntoPlayHistoryStore(filePath, [session], '2024-03-03T00:00:00.000Z')
  const changed: PlayHistorySessionDraft = {
    ...session,
    tracks: session.tracks.map((track) => ({ ...track, title: 'Rewritten Tag', artist: 'Other' }))
  }
  const second = await importIntoPlayHistoryStore(filePath, [changed], '2024-03-04T00:00:00.000Z')
  expect(first.imported).toBe(1)
  expect(second.imported).toBe(0)
  expect(second.skipped).toBe(1)
  expect(second.sessions).toHaveLength(1)
  expect(second.sessions[0].key).toBe(playHistorySessionKey(session))
  const stored = second.sessions[0].tracks
  expect(stored.length).toBeGreaterThan(0)
  const shown = presentPlayHistoryTrack(stored[0], {
    title: libraryTitle,
    artist: 'Library Artist'
  })
  expect(shown.title).toBe(session.tracks[0].title || session.tracks[0].fileName)
  expect(shown.artist).toBe(session.tracks[0].artist)
  expect(shown.matched).toBe(true)
  const unmatched = stored.find(
    (track) => track.title === 'Unmatched' || track.fileName === 'Lost.mp3'
  )
  expect(unmatched).toBeTruthy()
  const unmatchedView = presentPlayHistoryTrack(unmatched!, null)
  expect(unmatchedView.matched).toBe(false)
  expect(unmatchedView.title.length).toBeGreaterThan(0)
  expect(unmatchedView.title).not.toBe(libraryTitle)
}

describe('play history import', () => {
  it('accepts only explicit calendar dates', () => {
    expect(reliableCalendarDate('Friday')).toBeNull()
    expect(reliableCalendarDate('2024-03-02 23:10:00')).toBe('2024-03-02')
    expect(reliableCalendarDate('20241340')).toBeNull()
    expect(dateFromUnixSeconds(MARCH_SECOND)).toBe('2024-03-02')
    expect(decodeTraktorStartDate(TRAKTOR_MARCH)).toBe('2024-03-02')
  })

  it('imports a Serato session file once and keeps unmatched titles', async () => {
    const parsed = parseSeratoHistorySession(seratoSession(), '12.session')
    expect(parsed?.playedOn).toBe('2024-03-02')
    expect(parsed?.tracks.map((track) => track.title)).toEqual(['Midnight', 'Unmatched'])
    expect(parsed?.name).toBe('')
    await expectSnapshot(draft('serato', parsed!), 'Library Title')
  })

  it('imports Serato 4 sqlite history once and keeps the history-row title', async () => {
    const database = new Database(':memory:')
    database.exec(`
      CREATE TABLE history_session (id INTEGER PRIMARY KEY, start_time INTEGER, name TEXT);
      CREATE TABLE history_entry (
        id INTEGER PRIMARY KEY, session_id INTEGER, name TEXT, artist TEXT, album TEXT,
        genre TEXT, key TEXT, bpm REAL, length_sec INTEGER, length_ms INTEGER,
        portable_id TEXT, file_name TEXT, start_time INTEGER
      );
      INSERT INTO history_session VALUES (7, ${MARCH_SECOND}, '');
      INSERT INTO history_entry VALUES
        (1, 7, 'Midnight', 'Ada', 'Night', 'House', 'Am', 128, NULL, 200000, 'C:/Music/midnight.mp3', 'midnight.mp3', ${MARCH_SECOND}),
        (2, 7, 'Unmatched', 'Bea', '', '', '', NULL, 90, NULL, 'D:/Lost/ghost.mp3', 'ghost.mp3', ${MARCH_SECOND + 30});
    `)
    const parsed = readSeratoSqliteHistory(database)
    expect(parsed.available).toBe(true)
    expect(parsed.sessions[0].playedOn).toBe('2024-03-02')
    expect(parsed.sessions[0].tracks.map((track) => [track.position, track.title])).toEqual([
      [1, 'Midnight'],
      [2, 'Unmatched']
    ])
    database.close()
    await expectSnapshot(
      draft('serato', { ...parsed.sessions[0], sessionId: 'sqlite:7' }),
      'Library Title'
    )
  })

  it('returns unavailable when a Serato database has no history tables', () => {
    const database = new Database(':memory:')
    database.exec('CREATE TABLE asset (id INTEGER PRIMARY KEY)')
    expect(readSeratoSqliteHistory(database)).toEqual({ available: false, sessions: [] })
    database.close()
  })

  it('imports a Traktor history file once, including a track missing from its collection', async () => {
    const parsed = parseTraktorHistoryXml(traktorHistory, 'history_2024_03_02.nml')
    expect(parsed?.playedOn).toBe('2024-03-02')
    expect(parsed?.tracks.map((track) => track.title)).toEqual(['Night', 'Lost.mp3'])
    expect(parsed?.tracks[0].artist).toBe('Bea')
    expect(parsed?.tracks[1].artist).toBe('')
    await expectSnapshot(
      draft('traktor', {
        ...parsed!,
        tracks: parsed!.tracks.map((track) =>
          track.fileName === 'Lost.mp3' ? { ...track, title: '' } : track
        )
      }),
      'Library Title'
    )
  })

  it('imports rekordbox history once and still lists a track whose content row is gone', async () => {
    const parsed = parseRekordboxHistoryRows(
      [
        { id: 'folder', name: 'HISTORY', attribute: 1, dateCreated: null },
        { id: 'h1', name: 'Friday', attribute: 0, dateCreated: '2024-03-02 23:10:00', seq: 2 },
        { id: 'blank', name: '', attribute: 0, dateCreated: null, seq: 1 }
      ],
      [
        {
          historyId: 'h1',
          trackNo: 2,
          title: '',
          artist: '',
          filePath: '',
          fileName: 'ghost.mp3'
        },
        {
          historyId: 'h1',
          trackNo: 1,
          title: 'Midnight',
          artist: 'Ada',
          album: 'Night',
          filePath: 'C:/Music/midnight.mp3',
          fileName: 'midnight.mp3',
          durationSec: 200,
          bpm: 12800
        }
      ]
    )
    const friday = parsed.find((session) => session.sessionId === 'h1')
    expect(parsed.map((session) => session.sessionId)).not.toContain('folder')
    expect(friday?.playedOn).toBe('2024-03-02')
    expect(friday?.name).toBe('Friday')
    expect(friday?.tracks.map((track) => track.title)).toEqual(['Midnight', ''])
    expect(friday?.tracks[1].fileName).toBe('ghost.mp3')
    expect(friday?.tracks[0].bpm).toBe(128)
    expect(parsed.find((session) => session.sessionId === 'blank')?.playedOn).toBeNull()
    await expectSnapshot(
      draft('rekordbox', {
        ...friday!,
        tracks: friday!.tracks.map((track) =>
          track.fileName === 'ghost.mp3' ? { ...track, title: 'Unmatched' } : track
        )
      }),
      'Library Title'
    )
  })

  it('imports a CDJ history session without inventing a date', async () => {
    const parsed = parsePioneerHistorySessions(
      [
        { id: 4, name: '' },
        { id: 9, name: '20240302' }
      ],
      new Map([
        [
          4,
          [
            {
              title: 'Midnight',
              artist: 'Ada',
              filePath: '/Contents/one.mp3',
              fileName: 'one.mp3',
              entryIndex: 1
            },
            { title: '', artist: '', fileName: 'ghost.mp3', entryIndex: 2 }
          ]
        ],
        [9, [{ title: 'Dated', artist: 'Bea', entryIndex: 1 }]]
      ])
    )
    expect(parsed.find((session) => session.sessionId === '4')).toMatchObject({
      name: '',
      playedOn: null
    })
    expect(parsed.find((session) => session.sessionId === '9')?.playedOn).toBe('2024-03-02')
    const undated = parsed.find((session) => session.sessionId === '4')!
    expect(undated.tracks.map((track) => track.position)).toEqual([1, 2])
    await expectSnapshot(
      draft('pioneerUsb', {
        ...undated,
        tracks: undated.tracks.map((track) =>
          track.fileName === 'ghost.mp3' ? { ...track, title: 'Unmatched' } : track
        )
      }),
      'Library Title'
    )
    const merged = mergePlayHistorySessions(
      [],
      [draft('pioneerUsb', undated)],
      '2024-03-03T00:00:00.000Z'
    )
    expect(merged.sessions[0].tracks[1].title).toBe('')
    expect(presentPlayHistoryTrack(merged.sessions[0].tracks[1]).title).toBe('ghost.mp3')
  })
})
