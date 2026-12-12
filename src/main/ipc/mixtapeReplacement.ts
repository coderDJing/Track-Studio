import { ipcMain, type WebContents, type BrowserWindow } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type {
  ReplacementCommand,
  ReplacementPick,
  ReplacementPreview
} from '../../shared/mixtapeReplacement'
import { readStudioSourceGrid } from '../../shared/mixtapeStudioSourceGrid'
import { moveFields } from '../../shared/mixtapeTransitionMove'
import store from '../store'
import { isMixtapeStudioProject } from '../mixtapeProjectTempoDb'
import { getLibraryDb } from '../libraryDb'
import { getMixtapeStudioWindow } from '../window/mixtapeWindow'
import mainWindow from '../window/mainWindow'
import { listMixtapeItems, listMixtapeItemsByFilePath, type MixtapeItemRecord } from '../mixtapeDb'
import { mainFilePathKey } from '../filePathComparison'
import { loadSharedSongGridDefinitions } from '../services/sharedSongGrid'
import { readMixtapeSampleDuration } from '../services/mixtapeStudioSampleAssets'
import { studioSourceAudioExtensions } from '../services/mixtapeStudioSource'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { notifyMixtapeProjectRows } from './mixtapeProjectRows'
import { queueUnifiedDisplayWaveforms } from '../services/unifiedDisplayWaveformQueue'
import { log } from '../log'

const channel = 'mixtape:studio-replacement'
type Info = Record<string, unknown>
const info = (row: MixtapeItemRecord): Info => JSON.parse(row.infoJson || '{}')
const arrangementKeys = [
  ...moveFields,
  'startSec',
  'laneIndex',
  'mixOutSec',
  'positionLockIds',
  'masterTempo',
  'pitchSemitones',
  'pitchProfile',
  'loopSegment',
  'loopSegments',
  'studioCuts',
  'studioTrackBlocks',
  'studioVst',
  'studioKeyChanges',
  'studioTransitionFx',
  'studioTransitionFxRanges',
  'studioInitialFxKey',
  'studioInitialEnvelopeKeys'
]
function layout(rows: MixtapeItemRecord[]) {
  const placements = rows.map((row) => {
    const data = info(row)
    // Source annotations invalidate a pending replacement but never follow the new audio.
    return [
      row.id,
      row.mixOrder,
      row.filePath,
      data.studioPhrases,
      arrangementKeys.map((key) => data[key])
    ]
  })
  return createHash('sha256').update(JSON.stringify(placements)).digest('hex')
}
type Session = {
  pick: ReplacementPick
  databaseDir: string
  owner: WebContents
  before: MixtapeItemRecord
  layout: string
  busy: boolean
  phase: 'pick' | 'preview' | 'applied' | 'undone'
  after?: MixtapeItemRecord
  stamps?: string[]
}
const fileStamp = async (p: string) => {
  const s = await stat(p)
  if (!s.isFile()) throw Error('MIXTAPE_REPLACE_SOURCE')
  return [s.size, s.mtimeMs, s.ino].join(':')
}
function focus(win: BrowserWindow) {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

export function registerMixtapeReplacement() {
  const sessions = new Map<string, Session>()
  const owners = new WeakSet<WebContents>()
  const cancel = (s: Session) => {
    sessions.delete(s.pick.token)
    const event = { kind: 'cancel', token: s.pick.token }
    if (!s.owner.isDestroyed()) s.owner.send(channel, event)
    const host = mainWindow.instance
    if (host && !host.isDestroyed()) host.webContents.send(channel, event)
  }
  ipcMain.handle(channel, async ({ sender }, cmd: ReplacementCommand) => {
    const host = mainWindow.instance
    if (!host || host.isDestroyed()) return false
    if (cmd?.action === 'start') {
      const editor = getMixtapeStudioWindow(cmd.playlistId)?.target
      if (!editor || editor.webContents !== sender || !isMixtapeStudioProject(cmd.playlistId))
        return false
      const rows = listMixtapeItems(cmd.playlistId),
        before = rows.find((r) => r.id === cmd.itemId)
      if (!before) return false
      for (const old of sessions.values())
        if (old.phase === 'pick' || (old.owner === sender && old.phase === 'preview')) cancel(old)
      const pick = {
        token: randomUUID(),
        playlistId: cmd.playlistId,
        itemId: cmd.itemId,
        title: String(info(before).title || path.basename(before.filePath))
      }
      sessions.set(pick.token, {
        pick,
        before,
        owner: sender,
        databaseDir: store.databaseDir,
        layout: layout(rows),
        busy: false,
        phase: 'pick'
      })
      if (!owners.has(sender)) {
        owners.add(sender)
        sender.once('destroyed', () => {
          for (const s of sessions.values()) if (s.owner === sender) cancel(s)
        })
      }
      focus(host)
      host.webContents.send(channel, { kind: 'pick', pick })
      return pick.token
    }
    const s = sessions.get(cmd?.token)
    if (!s || s.busy) return false
    const { pick } = s,
      editor = getMixtapeStudioWindow(pick.playlistId)?.target
    if (!editor || editor.webContents !== s.owner) return false
    if (cmd.action === 'cancel') {
      if (
        (sender !== s.owner && sender !== host.webContents) ||
        !['pick', 'preview'].includes(s.phase)
      )
        return false
      cancel(s)
      if (sender === host.webContents) focus(editor)
      return true
    }
    s.busy = true
    const check = () => {
      if (
        sessions.get(pick.token) !== s ||
        store.databaseDir !== s.databaseDir ||
        s.owner.isDestroyed() ||
        getMixtapeStudioWindow(pick.playlistId)?.target !== editor
      )
        throw Error('MIXTAPE_REPLACE_CHANGED')
    }
    try {
      if (cmd.action === 'choose') {
        if (sender !== host.webContents || s.phase !== 'pick') return false
        const song = cmd.song
        if (
          !song ||
          !path.isAbsolute(song.filePath) ||
          !studioSourceAudioExtensions().includes(path.extname(song.filePath).toLowerCase()) ||
          mainFilePathKey(song.filePath) === mainFilePathKey(s.before.filePath)
        )
          return false
        const [stamps, duration, grids] = await Promise.all([
          Promise.all([s.before.filePath, song.filePath].map(fileStamp)),
          readMixtapeSampleDuration(song.filePath),
          loadSharedSongGridDefinitions([song.filePath])
        ])
        if (!duration || !Number.isFinite(duration)) return false
        const grid =
          readStudioSourceGrid(grids.get(song.filePath)) ?? readStudioSourceGrid(song.grid)
        const original = info(s.before),
          next: Info = {}
        for (const k of arrangementKeys) if (original[k] !== undefined) next[k] = original[k]
        for (const k of ['title', 'artist', 'album', 'genre', 'key'] as const)
          if (typeof song[k] === 'string') next[k] = song[k]
        next.filePath = song.filePath
        next.fileName = path.basename(song.filePath)
        next.fileFormat = path.extname(song.filePath).slice(1).toUpperCase()
        next.durationSec = duration
        next.duration = [
          Math.floor(duration / 60),
          String(Math.floor(duration) % 60).padStart(2, '0')
        ].join(':')
        if (song.sourceSetItemId) next.sourceSetItemId = song.sourceSetItemId
        next.originalKey = song.key
        if (Number.isFinite(song.bpm) && Number(song.bpm) > 0) next.originalBpm = song.bpm
        if (grid) next.studioSourceGrid = grid
        // Only the replacement source may supply stem assets.
        const donor = listMixtapeItemsByFilePath(song.filePath)
          .map(info)
          .find((x) => x.stemStatus === 'ready' && x.stemVocalPath)
        if (donor)
          for (const k of [
            'stemStatus',
            'stemReadyAt',
            'stemModel',
            'stemVersion',
            'stemVocalPath',
            'stemInstPath',
            'stemBassPath',
            'stemDrumsPath'
          ])
            if (donor[k] !== undefined) next[k] = donor[k]
        check()
        s.stamps = stamps
        s.after = {
          ...s.before,
          filePath: song.filePath,
          originPlaylistUuid: song.playlistId || null,
          originPathSnapshot: song.playlistPath || null,
          infoJson: JSON.stringify(next)
        }
        const preview: ReplacementPreview = {
          ...pick,
          filePath: song.filePath,
          infoJson: s.after.infoJson!,
          grid: grid ?? undefined
        }
        s.phase = 'preview'
        s.owner.send(channel, { kind: 'preview', preview })
        focus(editor)
        return true
      }
      if (sender !== s.owner || !s.after || !s.stamps) return false
      const undo = cmd.action === 'undo'
      if (
        cmd.action === 'apply'
          ? s.phase !== 'preview'
          : undo
            ? s.phase !== 'applied'
            : cmd.action !== 'redo' || s.phase !== 'undone'
      )
        return false
      assertLibraryMergeMutationAllowed()
      const stamps = await Promise.all([s.before.filePath, s.after.filePath].map(fileStamp))
      if (!isDeepStrictEqual(stamps, s.stamps)) throw Error('MIXTAPE_REPLACE_CHANGED')
      check()
      assertLibraryMergeMutationAllowed()
      const db = getLibraryDb()
      if (!db) return false
      const after = { ...s.after }
      if (cmd.action === 'apply') {
        if (
          !Number.isFinite(cmd.limit) ||
          cmd.limit <= 0 ||
          !Number.isFinite(cmd.start) ||
          cmd.start < 0
        )
          return false
        after.infoJson = JSON.stringify({
          ...info(after),
          mixOutSec: cmd.limit,
          startSec: cmd.start
        })
      }
      db.transaction(() => {
        const rows = listMixtapeItems(pick.playlistId),
          current = rows.find((r) => r.id === pick.itemId)
        const from = undo ? after : s.before,
          to = undo ? s.before : after
        if (
          !current ||
          mainFilePathKey(current.filePath) !== mainFilePathKey(from.filePath) ||
          (cmd.action === 'apply' && s.layout !== layout(rows))
        )
          throw Error('MIXTAPE_REPLACE_CHANGED')
        const currentInfo = info(current),
          old = info(from),
          next = info(to)
        if (cmd.action === 'apply' && !isDeepStrictEqual(currentInfo, old))
          throw Error('MIXTAPE_REPLACE_CHANGED')
        for (const k of new Set([...Object.keys(old), ...Object.keys(next)])) {
          if (isDeepStrictEqual(old[k], next[k])) continue
          if (!isDeepStrictEqual(old[k], currentInfo[k])) throw Error('MIXTAPE_REPLACE_CHANGED')
          if (next[k] === undefined) delete currentInfo[k]
          else currentInfo[k] = next[k]
        }
        db.prepare(
          'UPDATE mixtape_items SET file_path=?,origin_playlist_uuid=?,origin_path_snapshot=?,info_json=? WHERE playlist_uuid=? AND id=?'
        ).run(
          to.filePath,
          to.originPlaylistUuid ?? null,
          to.originPathSnapshot ?? null,
          JSON.stringify(currentInfo),
          pick.playlistId,
          pick.itemId
        )
      })()
      s.after = after
      s.phase = undo ? 'undone' : 'applied'
      notifyMixtapeProjectRows(pick.playlistId, sender)
      try {
        queueUnifiedDisplayWaveforms([undo ? s.before.filePath : after.filePath])
      } catch (error) {
        log.error('[mixtape] replacement waveform', error)
      }
      return true
    } finally {
      s.busy = false
    }
  })
}
