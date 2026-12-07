import fs from 'node:fs/promises'
import path from 'node:path'
import { app } from 'electron'
import { PIONEER_HISTORY_ROOT_ID } from '../../../shared/pioneerUsbHistory'
import {
  playHistorySourceId,
  type ParsedHistorySession,
  type PlayHistorySessionDraft,
  type PlayHistorySourceKind
} from '../../../shared/playHistory'
import { isSeratoV4SourcePath } from '../../../shared/externalLibrary'
import { runRekordboxDesktopHelper } from '../rekordboxDesktopLibrary/helper'
import {
  loadPioneerPlaylistTracksByDrivePath,
  loadPioneerPlaylistTreeByDrivePath
} from '../pioneerDeviceLibrary/tree'
import { withPioneerUsbRead } from '../pioneerDeviceLibrary/usbWrite'
import { parsePioneerHistorySessions, type PioneerHistoryTrackSnapshot } from './pioneerHistory'
import {
  parseRekordboxHistoryRows,
  type RekordboxHistoryRow,
  type RekordboxHistoryTrackRow
} from './rekordboxHistory'
import { parseSeratoHistorySession } from './seratoSession'
import { openSeratoHistoryDatabase, readSeratoSqliteHistory } from './seratoSqlite'
import { parseTraktorHistoryXml } from './traktorHistory'

export type PlayHistoryReadRequest = {
  sourceKind: PlayHistorySourceKind
  sourcePath: string
  libraryType?: 'deviceLibrary' | 'oneLibrary'
}

export type PlayHistoryReadResult = {
  available: boolean
  sourceId: string
  reason?: string
  sessions: PlayHistorySessionDraft[]
}

const text = (value: unknown) => String(value ?? '').trim()

const stamp = (
  sourceKind: PlayHistorySourceKind,
  sourceId: string,
  sessions: ParsedHistorySession[]
): PlayHistorySessionDraft[] => sessions.map((session) => ({ ...session, sourceKind, sourceId }))

const legacySeratoSessionDirs = () => [
  path.join(app.getPath('music'), '_Serato_', 'History', 'Sessions'),
  path.join(app.getPath('home'), 'Music', '_Serato_', 'History', 'Sessions'),
  path.join(app.getPath('home'), '_Serato_', 'History', 'Sessions')
]

const readSessionDir = async (directory: string) => {
  const entries = await fs.readdir(directory).catch(() => [])
  const sessions: ParsedHistorySession[] = []
  for (const name of entries.filter((entry) => entry.toLowerCase().endsWith('.session')).sort()) {
    const data = await fs.readFile(path.join(directory, name)).catch(() => null)
    if (!data) continue
    const parsed = parseSeratoHistorySession(data, name)
    if (parsed) sessions.push(parsed)
  }
  return sessions
}

const readSerato = async (sourcePath: string): Promise<PlayHistoryReadResult> => {
  const sourceId = playHistorySourceId('serato', sourcePath)
  const stat = await fs.stat(sourcePath).catch(() => null)
  if (!stat) return { available: false, sourceId, reason: 'missing', sessions: [] }

  const sessionDirs = [path.join(sourcePath, 'History', 'Sessions')]
  if (isSeratoV4SourcePath(sourcePath)) sessionDirs.push(...legacySeratoSessionDirs())
  const fileSessions: ParsedHistorySession[] = []
  let sawSessionDir = false
  for (const directory of sessionDirs) {
    if (!(await fs.stat(directory).catch(() => null))?.isDirectory()) continue
    sawSessionDir = true
    fileSessions.push(...(await readSessionDir(directory)))
  }

  const sqlitePath = path.join(sourcePath, 'master.sqlite')
  const sqliteStat = await fs.stat(sqlitePath).catch(() => null)
  if (!sqliteStat?.isFile()) {
    return {
      available: sawSessionDir || stat.isDirectory(),
      sourceId,
      sessions: stamp('serato', sourceId, fileSessions)
    }
  }

  try {
    const database = openSeratoHistoryDatabase(sqlitePath)
    try {
      const sqlite = readSeratoSqliteHistory(database)
      if (!sqlite.available && !fileSessions.length) {
        return { available: false, sourceId, reason: 'serato-history-tables-missing', sessions: [] }
      }
      return {
        available: true,
        sourceId,
        sessions: stamp('serato', sourceId, [...sqlite.sessions, ...fileSessions])
      }
    } finally {
      database.close()
    }
  } catch (error) {
    if (fileSessions.length) {
      return { available: true, sourceId, sessions: stamp('serato', sourceId, fileSessions) }
    }
    return {
      available: false,
      sourceId,
      reason: error instanceof Error ? error.message : 'serato-history-unreadable',
      sessions: []
    }
  }
}

const readTraktor = async (sourcePath: string): Promise<PlayHistoryReadResult> => {
  const collectionPath = sourcePath.toLowerCase().endsWith('.nml')
    ? sourcePath
    : path.join(sourcePath, 'collection.nml')
  const sourceId = playHistorySourceId('traktor', collectionPath)
  if (!(await fs.stat(collectionPath).catch(() => null))?.isFile()) {
    return { available: false, sourceId, reason: 'missing', sessions: [] }
  }
  const historyDir = path.join(path.dirname(collectionPath), 'History')
  if (!(await fs.stat(historyDir).catch(() => null))?.isDirectory()) {
    return { available: true, sourceId, sessions: [] }
  }
  const names = (await fs.readdir(historyDir).catch(() => [])).filter((name) =>
    name.toLowerCase().endsWith('.nml')
  )
  const sessions: ParsedHistorySession[] = []
  let parsedFile = false
  for (const name of names.sort()) {
    const xml = await fs.readFile(path.join(historyDir, name), 'utf8').catch(() => '')
    if (!xml.trim()) continue
    parsedFile = true
    const parsed = parseTraktorHistoryXml(xml, name)
    if (parsed) sessions.push(parsed)
  }
  if (names.length && parsedFile && !sessions.length) {
    return { available: false, sourceId, reason: 'traktor-history-unrecognized', sessions: [] }
  }
  return { available: true, sourceId, sessions: stamp('traktor', sourceId, sessions) }
}

const readRekordbox = async (): Promise<PlayHistoryReadResult> => {
  try {
    const result = await runRekordboxDesktopHelper<
      {
        available?: boolean
        dbPath?: string
        reason?: string
        histories?: RekordboxHistoryRow[]
        tracks?: RekordboxHistoryTrackRow[]
      },
      Record<string, unknown>
    >('load-history', {})
    const sourceId = playHistorySourceId('rekordbox', text(result?.dbPath))
    if (!result?.available) {
      return {
        available: false,
        sourceId,
        reason: text(result?.reason) || 'unavailable',
        sessions: []
      }
    }
    return {
      available: true,
      sourceId,
      sessions: stamp(
        'rekordbox',
        sourceId,
        parseRekordboxHistoryRows(result.histories || [], result.tracks || [])
      )
    }
  } catch (error) {
    return {
      available: false,
      sourceId: playHistorySourceId('rekordbox', ''),
      reason: error instanceof Error ? error.message : 'rekordbox-history-unreadable',
      sessions: []
    }
  }
}

const readPioneer = async (
  sourcePath: string,
  libraryType: 'deviceLibrary' | 'oneLibrary'
): Promise<PlayHistoryReadResult> => {
  const sourceId = playHistorySourceId('pioneerUsb', sourcePath, libraryType)
  if (!sourcePath) return { available: false, sourceId, reason: 'missing', sessions: [] }
  try {
    return await withPioneerUsbRead(sourcePath, async () => {
      const tree = await loadPioneerPlaylistTreeByDrivePath(sourcePath, libraryType)
      const tracksById = new Map<number, PioneerHistoryTrackSnapshot[]>()
      for (const session of tree.history) {
        const loaded = await loadPioneerPlaylistTracksByDrivePath(
          sourcePath,
          PIONEER_HISTORY_ROOT_ID + session.id,
          libraryType,
          { includeRuntime: false }
        )
        tracksById.set(
          session.id,
          loaded.tracks.map((track) => ({
            title: track.title,
            artist: track.artist,
            album: track.album,
            genre: track.genre,
            filePath: track.filePath,
            fileName: track.fileName,
            durationSec: track.durationSec,
            bpm: track.bpm,
            key: track.key,
            entryIndex: track.entryIndex
          }))
        )
      }
      return {
        available: true,
        sourceId,
        sessions: stamp(
          'pioneerUsb',
          sourceId,
          parsePioneerHistorySessions(tree.history, tracksById)
        )
      }
    })
  } catch (error) {
    return {
      available: false,
      sourceId,
      reason: error instanceof Error ? error.message : 'pioneer-history-unreadable',
      sessions: []
    }
  }
}

export const readPlayHistorySource = async (
  request: PlayHistoryReadRequest
): Promise<PlayHistoryReadResult> => {
  if (request.sourceKind === 'serato') return readSerato(request.sourcePath)
  if (request.sourceKind === 'traktor') return readTraktor(request.sourcePath)
  if (request.sourceKind === 'rekordbox') return readRekordbox()
  if (request.sourceKind === 'pioneerUsb') {
    const libraryType = request.libraryType === 'oneLibrary' ? 'oneLibrary' : 'deviceLibrary'
    return readPioneer(request.sourcePath, libraryType)
  }
  return { available: false, sourceId: '', reason: 'unsupported', sessions: [] }
}
