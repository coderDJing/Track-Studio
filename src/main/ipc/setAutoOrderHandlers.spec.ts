// Run: pnpm exec vitest run src/main/ipc/setAutoOrderHandlers.spec.ts
import Database from 'better-sqlite3'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildSetAutoOrder,
  type SetAutoOrderRequest,
  type SetAutoOrderResult
} from '../../shared/setAutoOrder'
import { createSongBeatGridMapV2FromClips } from '../../shared/songBeatGridMapV2'
import type { ISongInfo } from '../../types/globals'
import type { SqliteDatabase } from '../libraryDb'
import { applyLibraryDbSchema } from '../libraryDbSchema'
import { registerFilePathComparison } from '../filePathComparison'
import {
  listSetItemsByPlaylist,
  loadSetAutoOrderView,
  loadSetOrderBlocks,
  readStoredSetOrderBlocks,
  reorderSetPlaylistItems,
  storeSetOrderBlocks
} from '../setListDb'
import { registerSetAutoOrderHandlers } from './setAutoOrderHandlers'
import { decodeSetTransition } from '../services/setTransitionAudition'

const ipc = vi.hoisted(() => ({
  handle:
    vi.fn<
      (
        channel: string,
        callback: (event: unknown, request: SetAutoOrderRequest) => Promise<SetAutoOrderResult>
      ) => void
    >()
}))
vi.mock('electron', () => ({ ipcMain: ipc }))
vi.mock('../services/setTransitionAudition', () => ({ decodeSetTransition: vi.fn() }))
vi.mock('../libraryTreeDb', () => ({
  loadLibraryNodes: () => [{ uuid: 'set', nodeType: 'setList' }]
}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../store', () => ({ default: { databaseDir: 'test-store' } }))
const catalog = vi.hoisted(() => ({
  getManagedSongLists: vi.fn(),
  readManagedSongList: vi.fn()
}))
vi.mock('../services/globalSongSearch', () => ({ default: catalog }))
vi.mock('../libraryDb', () => ({
  getLibraryDb: () => db,
  isSqliteRow: (row: unknown) => !!row && typeof row === 'object'
}))

let db: SqliteDatabase
const energyById: Record<string, number> = { opening: 45, peak: 85, warm: 50 }
const makeSongs = (): ISongInfo[] =>
  listSetItemsByPlaylist('set').map((item) => ({
    setItemId: item.id,
    filePath: item.filePath,
    fileName: item.filePath,
    fileFormat: 'mp3',
    cover: null,
    title: item.id,
    artist: undefined,
    album: undefined,
    duration: '3:00',
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: undefined,
    bpm: 125,
    key: '8A',
    energyAlgorithmVersion: 11,
    energyScore: energyById[item.id]
  }))
const loadSetSongs = vi.fn(async (_uuid: string, _persistSnapshot: false) => ({
  scanData: makeSongs()
}))
const order = () => listSetItemsByPlaylist('set').map((track) => track.id)
const event = { sender: new EventEmitter() }
const run = (request: SetAutoOrderRequest) => ipc.handle.mock.calls[0][1](event, request)
const createApplyRequest = async (): Promise<Extract<SetAutoOrderRequest, { action: 'apply' }>> => {
  const result = await run({ playlistUuid: 'set', action: 'preview' })
  if (result.status !== 'preview') throw new Error('expected a read-only preview')
  return {
    playlistUuid: 'set',
    action: 'apply',
    mode: 'raise',
    order: {
      previousIds: result.tracks.map((track) => track.setItemId),
      orderedIds: buildSetAutoOrder(result.tracks, 'raise')
    }
  }
}

beforeEach(() => {
  db = new Database(':memory:')
  registerFilePathComparison(db)
  applyLibraryDbSchema(db, 0)
  db.exec(`
    INSERT INTO library_nodes (uuid, dir_name, node_type) VALUES ('set', '333', 'setList');
    INSERT INTO set_items (id, playlist_uuid, file_path, sort_order, created_at_ms)
    VALUES ('opening', 'set', 'opening.mp3', 1, 1),
           ('peak', 'set', 'shared.mp3', 2, 2),
           ('warm', 'set', 'shared.mp3', 3, 3);
  `)
  ipc.handle.mockClear()
  vi.mocked(decodeSetTransition).mockReset()
  loadSetSongs.mockClear()
  registerSetAutoOrderHandlers(loadSetSongs)
})

afterEach(() => db.close())

describe('must-play bridge preview and apply', () => {
  let root: string
  let filePath: string
  const request = (
    source: 'set' | 'curated'
  ): Extract<SetAutoOrderRequest, { action: 'bridge' }> => ({
    playlistUuid: 'set',
    action: 'bridge',
    baseIds: order(),
    blocks: [],
    bridge: {
      source,
      anchorIds: ['opening'],
      mode: 'steady',
      priority: 'balanced',
      harmonyMode: 'auto',
      keepFirst: true,
      keepLast: false,
      limit: 2,
      preserveOrder: true
    }
  })
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'set-bridge-'))
    filePath = join(root, 'track.mp3')
    writeFileSync(filePath, 'bridge')
    const track = {
      ...makeSongs()[0],
      filePath,
      fileName: 'track.mp3',
      title: 'Curated',
      setItemId: undefined
    }
    catalog.getManagedSongLists.mockReturnValue([
      { uuid: 'filter', libraryName: 'FilterLibrary' },
      {
        uuid: 'curated',
        libraryName: 'CuratedLibrary',
        relPath: 'library/curated/list',
        absPath: root
      }
    ])
    catalog.readManagedSongList.mockReset().mockResolvedValue([track, track, makeSongs()[0]])
    await run({ playlistUuid: 'set', action: 'preview' })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  async function bridgeApplyRequest(): Promise<Extract<SetAutoOrderRequest, { action: 'apply' }>> {
    const result = await run(request('curated'))
    if (result.status !== 'bridged') throw new Error('expected a bridge preview')
    expect(catalog.readManagedSongList).toHaveBeenCalledTimes(1)
    expect(result.additions).toHaveLength(1)
    expect(result.additions[0]).not.toHaveProperty('filePath')
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    return {
      playlistUuid: 'set',
      action: 'apply',
      mode: 'steady',
      order: { previousIds: order(), orderedIds: result.plan.orderedIds }
    }
  }

  it('never scans curated lists in SET mode, and filters duplicate files and foreign IDs', async () => {
    const result = await run(request('set'))
    if (result.status !== 'bridged') throw new Error('expected a bridge preview')
    expect(result.additions).toEqual([])
    expect(result.plan.slots).toEqual([{ id: 'peak', alternatives: [] }])
    expect(catalog.readManagedSongList).not.toHaveBeenCalled()
    expect(await run({ ...request('set'), baseIds: ['opening', 'peak', 'unknown'] })).toEqual({
      status: 'failed'
    })
  })

  it('writes only proposed references, resolves fresh IDs and undoes exactly the issued additions', async () => {
    const apply = await bridgeApplyRequest()
    const forged = { ...apply, order: { previousIds: order(), orderedIds: [...order(), 'fake'] } }
    expect(await run(forged)).toEqual({ status: 'conflict' })
    const result = await run(apply)
    if (result.status !== 'ordered') throw new Error('expected bridge write')
    expect(order()).toEqual(result.undo.orderedIds)
    expect(order()[1]).not.toBe(apply.order.orderedIds[1])
    expect(listSetItemsByPlaylist('set')[1]).toMatchObject({
      filePath,
      originPlaylistUuid: 'curated'
    })
    const undo = { playlistUuid: 'set', action: 'undo', undo: result.undo } as const
    expect(await run({ ...undo, undo: { ...result.undo, previousIds: order().slice(1) } })).toEqual(
      { status: 'conflict' }
    )
    expect(await run(undo)).toEqual({ status: 'restored' })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    expect(statSync(filePath).size).toBe(6)
  })

  it('does not write if the source changed after preview', async () => {
    const apply = await bridgeApplyRequest()
    writeFileSync(filePath, 'replaced file')
    expect(await run(apply)).toEqual({ status: 'conflict' })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
  })

  it('only auditions the bound curated candidate while its file is unchanged', async () => {
    const apply = await bridgeApplyRequest()
    const audition = {
      action: 'audition',
      playlistUuid: 'set',
      fromId: 'opening',
      toId: apply.order.orderedIds[1]
    } as const
    const clips = { outgoing: new Float32Array(2), incoming: new Float32Array(2) }
    vi.mocked(decodeSetTransition).mockResolvedValueOnce(clips)
    expect(await run(audition)).toEqual({ status: 'audition', clips })
    expect(decodeSetTransition).toHaveBeenCalledWith(
      join('test-store', 'library', 'opening.mp3'),
      filePath,
      expect.any(AbortSignal)
    )
    writeFileSync(filePath, 'replaced')
    expect(await run(audition)).toEqual({ status: 'conflict' })
    await run(request('set'))
    expect(await run(audition)).toEqual({ status: 'rejected' })
    expect(decodeSetTransition).toHaveBeenCalledTimes(1)
    expect(order()).toEqual(apply.order.previousIds)
  })

  it('remaps curated candidate locks and the viewport to new entries, then restores old locks', async () => {
    const original = [{ id: 'old', itemIds: ['peak', 'warm'] }]
    storeSetOrderBlocks('set', original)
    await run({ playlistUuid: 'set', action: 'preview' })
    const apply = await bridgeApplyRequest()
    const rowKey = apply.order.orderedIds[1]
    const result = await run({
      ...apply,
      blocks: [{ id: 'joined', itemIds: ['opening', rowKey] }],
      view: { mode: 'steady', rowKey, rowOffset: 5, scrollTop: 8, scrollLeft: 1 }
    })
    if (result.status !== 'ordered') throw new Error('expected bridge write')
    const added = order()[1]
    expect(added).not.toBe(rowKey)
    expect(loadSetAutoOrderView('set')?.rowKey).toBe(added)
    const locks = [{ id: 'joined', itemIds: ['opening', added] }]
    expect(result.undo.orderedBlocks).toEqual(locks)
    expect(loadSetOrderBlocks('set')).toEqual(locks)
    const undo = { playlistUuid: 'set', action: 'undo', undo: result.undo } as const
    expect(await run({ ...undo, undo: { ...result.undo, previousBlocks: [] } })).toEqual({
      status: 'conflict'
    })
    expect(await run(undo)).toEqual({ status: 'restored' })
    expect(loadSetOrderBlocks('set')).toEqual(original)
    expect(await run(undo)).toEqual({ status: 'conflict' })
  })

  it('checks source cues before writing and protects subsequent cue edits on undo', async () => {
    const apply = await bridgeApplyRequest()
    const [track] = await catalog.readManagedSongList()
    catalog.readManagedSongList.mockResolvedValue([{ ...track, memoryCues: [{ sec: 2 }] }])
    const choice = await run(apply)
    if (choice.status !== 'choose-cues') throw new Error('missing Cue selection')
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    const result = await run({ ...apply, cueAnswer: { revision: choice.revision, inherit: [0] } })
    if (result.status !== 'ordered') throw new Error('expected successful bridge import')
    expect(
      JSON.parse(listSetItemsByPlaylist('set')[1].analysisJson!).setCues.memoryCues[0].sec
    ).toBe(2)
    db.prepare('UPDATE set_items SET analysis_json = NULL WHERE id = ?').run(
      result.undo.orderedIds[1]
    )
    expect(await run({ playlistUuid: 'set', action: 'undo', undo: result.undo })).toEqual({
      status: 'conflict'
    })
    expect(order()).toEqual(result.undo.orderedIds)
  })

  it('rolls back new items and ordering together on a database error', async () => {
    const apply = await bridgeApplyRequest()
    db.exec(
      "CREATE TRIGGER fail_bridge BEFORE UPDATE ON set_items BEGIN SELECT RAISE(ABORT,'write failed'); END"
    )
    expect(await run(apply)).toEqual({ status: 'failed' })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
  })
})

describe('SET auto-order IPC', () => {
  const audition = {
    playlistUuid: 'set',
    action: 'audition',
    fromId: 'opening',
    toId: 'warm'
  } as const
  const clips = { outgoing: new Float32Array(2), incoming: new Float32Array(2) }
  it('auditions by preview entry IDs, without changing the order or invalidating apply', async () => {
    expect(await run(audition)).toEqual({ status: 'conflict' })
    const request = await createApplyRequest()
    expect(await run({ ...audition, toId: 'opening' })).toEqual({ status: 'rejected' })
    expect(await run({ ...audition, toId: 'unlisted.wav' })).toEqual({ status: 'rejected' })
    expect(decodeSetTransition).not.toHaveBeenCalled()
    vi.mocked(decodeSetTransition).mockResolvedValueOnce(clips)
    expect(await run(audition)).toEqual({ status: 'audition', clips })
    expect(decodeSetTransition).toHaveBeenCalledWith(
      join('test-store', 'library', 'opening.mp3'),
      join('test-store', 'library', 'shared.mp3'),
      expect.any(AbortSignal)
    )
    expect(order()).toEqual(request.order.previousIds)
    expect((await run(request)).status).toBe('ordered')
  })
  it('checks audition paths using the same platform rules as apply', async () => {
    await createApplyRequest()
    db.exec("UPDATE set_items SET file_path=UPPER(file_path) WHERE id IN ('opening', 'warm')")
    vi.mocked(decodeSetTransition).mockResolvedValueOnce(clips)
    const isWindows = process.platform === 'win32'
    expect((await run(audition)).status).toBe(isWindows ? 'audition' : 'conflict')
    expect(decodeSetTransition).toHaveBeenCalledTimes(isWindows ? 1 : 0)
  })
  it('drops results on cancellation, file changes and window destruction', async () => {
    await createApplyRequest()
    vi.mocked(decodeSetTransition).mockResolvedValue(clips)
    const pending = run(audition)
    await run({ playlistUuid: 'set', action: 'cancel-audition' })
    expect((await pending).status).toBe('cancelled')
    expect(vi.mocked(decodeSetTransition).mock.calls[0][2].aborted).toBe(true)
    const closed = run(audition)
    event.sender.emit('destroyed')
    expect((await closed).status).toBe('cancelled')
    expect(event.sender.listenerCount('destroyed')).toBe(0)
    const stale = run(audition)
    db.exec("UPDATE set_items SET file_path='new.wav' WHERE id='warm'")
    expect((await stale).status).toBe('conflict')
    expect((await run(audition)).status).toBe('conflict')
    expect(decodeSetTransition).toHaveBeenCalledTimes(3)
  })
  it('does not decode unavailable preview entries', async () => {
    loadSetSongs.mockImplementationOnce(async () => ({
      scanData: makeSongs().map((s) => ({ ...s, fileMissing: s.setItemId === 'warm' }))
    }))
    await createApplyRequest()
    expect(await run(audition)).toEqual({ status: 'rejected' })
    expect(decodeSetTransition).not.toHaveBeenCalled()
  })
  it('plans against locks made in the draft order without changing the disk roster', async () => {
    const draft = {
      action: 'preview',
      playlistUuid: 'set',
      draftOrderIds: ['warm', 'opening', 'peak'],
      draftBlocks: [{ id: 'pair', itemIds: ['warm', 'opening'] }],
      options: { keepFirst: true }
    } satisfies SetAutoOrderRequest
    const result = await run(draft)
    if (result.status !== 'preview') throw new Error('expected draft preview')
    for (const mode of Object.values(result.plans.modes)) {
      expect(mode.orderedIds).toEqual(draft.draftOrderIds)
    }
    expect(result.tracks.map((track) => track.setItemId)).toEqual(order())
    expect(result.blocks).toEqual([])
    expect(await run({ ...draft, draftOrderIds: ['warm', 'peak', 'peak'] })).toEqual({
      status: 'conflict'
    })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    expect(readStoredSetOrderBlocks('set')).toEqual([])
  })
  it('commits the preview position and applied order together', async () => {
    const request = await createApplyRequest()
    const view = {
      mode: 'raise',
      rowKey: 'warm',
      rowOffset: 45,
      scrollTop: 120,
      scrollLeft: 0
    } as const
    db.exec(
      "CREATE TRIGGER reject_view BEFORE INSERT ON set_auto_order_views BEGIN SELECT RAISE(ABORT,'write failed'); END"
    )
    expect(await run({ ...request, view })).toEqual({ status: 'failed' })
    expect(order()).toEqual(request.order.previousIds)
    db.exec('DROP TRIGGER reject_view')
    expect(await run({ ...request, view })).toMatchObject({ status: 'ordered' })
    expect(await run({ playlistUuid: 'set', action: 'preview' })).toMatchObject({ savedView: view })
  })
  it('restores the SET view from disk for a new window and removes it with its playlist', async () => {
    const view = {
      mode: 'lower',
      rowKey: 'warm',
      rowOffset: 14,
      scrollTop: 183.5,
      scrollLeft: 21
    } as const
    await createApplyRequest()
    expect(await run({ playlistUuid: 'set', action: 'remember-view', view })).toEqual({
      status: 'remembered'
    })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    const dir = mkdtempSync(join(tmpdir(), 'frkb-set-order-'))
    try {
      const file = join(dir, 'library.sqlite')
      db.prepare('VACUUM INTO ?').run(file)
      db.close()
      db = new Database(file)
      db.pragma('foreign_keys = ON')
      ipc.handle.mockClear()
      registerSetAutoOrderHandlers(loadSetSongs)
      const result = await ipc.handle.mock.calls[0][1](
        { sender: {} },
        { playlistUuid: 'set', action: 'preview' }
      )
      expect(result).toMatchObject({ status: 'preview', savedView: view })
      db.prepare('DELETE FROM library_nodes WHERE uuid = ?').run('set')
      expect(db.prepare('SELECT * FROM set_auto_order_views').all()).toEqual([])
    } finally {
      db.close()
      db = new Database(':memory:')
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('previews without writing, applies the chosen order by item ID, and restores the previous order', async () => {
    const request = await createApplyRequest()
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    const result = await run(request)
    expect(ipc.handle.mock.calls[0][0]).toBe('setList:auto-order')
    expect(loadSetSongs).toHaveBeenCalledWith('set', false)
    expect(result.status).toBe('ordered')
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    expect(order()).toEqual(['opening', 'warm', 'peak'])
    expect(await run({ playlistUuid: 'set', action: 'undo', undo: result.undo })).toEqual({
      status: 'restored'
    })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
  })

  it('preserves an order edited while the exact SET load was in flight', async () => {
    const request = await createApplyRequest()
    loadSetSongs.mockImplementationOnce(async () => {
      const scanData = makeSongs()
      reorderSetPlaylistItems('set', ['warm', 'peak', 'opening'])
      return { scanData }
    })
    expect(await run(request)).toEqual({ status: 'conflict' })
    expect(order()).toEqual(['warm', 'peak', 'opening'])
  })

  it('uses the canonical grid tempo for both the displayed preview and ranking input', async () => {
    const grid = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, bpm: 140, anchorSec: 0, downbeatBeatOffset: 0 },
        { startSec: 20, bpm: 125, anchorSec: 20, downbeatBeatOffset: 0 }
      ],
      'manual'
    )
    expect(grid).not.toBeNull()
    loadSetSongs.mockImplementationOnce(async () => ({
      scanData: makeSongs().map((song) =>
        song.setItemId === 'opening'
          ? { ...song, bpm: undefined, beatGridMap: grid ?? undefined }
          : song
      )
    }))
    const result = await run({ playlistUuid: 'set', action: 'preview' })
    if (result.status !== 'preview') throw new Error('expected a preview')
    expect(result.tracks[0]).toMatchObject({
      bpm: undefined,
      dynamicBpms: [140, 125],
      bpmDisplay: '140 -> 125'
    })
    expect(result.tracks[1]).toMatchObject({ bpm: 125, bpmDisplay: '125' })
  })

  it('uses the same auxiliary energy scores in the preview and the confirmed order', async () => {
    const loadWithEnergy = async () => ({
      scanData: makeSongs().map((song): ISongInfo => ({
        ...song,
        energyScore: 70,
        energyAnalysis: {
          version: 11,
          model: 'musicnn-deam-emomusic-structure-v11',
          sustainedScore: 70,
          averageScore: 70,
          medianScore: 70,
          peakScore: 95,
          rangeScore: 20,
          confidence: 85,
          patchCount: 50,
          highEnergyCoverageScore: energyById[song.setItemId || ''],
          drivingScore: energyById[song.setItemId || '']
        }
      }))
    })
    loadSetSongs.mockImplementationOnce(loadWithEnergy).mockImplementationOnce(loadWithEnergy)
    const request = await createApplyRequest()
    expect(request.order.orderedIds).toEqual(['opening', 'warm', 'peak'])
    expect((await run(request)).status).toBe('ordered')
    expect(order()).toEqual(['opening', 'warm', 'peak'])
  })

  it('checks the roster again when undo races a playlist edit', async () => {
    const result = await run(await createApplyRequest())
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    loadSetSongs.mockImplementationOnce(async () => {
      const scanData = makeSongs()
      reorderSetPlaylistItems('set', ['warm', 'peak', 'opening'])
      return { scanData }
    })
    expect(await run({ playlistUuid: 'set', action: 'undo', undo: result.undo })).toEqual({
      status: 'conflict'
    })
    expect(order()).toEqual(['warm', 'peak', 'opening'])
  })

  it('rejects undo after the roster changes and prevents partial writes in exact mode', async () => {
    const result = await run(await createApplyRequest())
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    db.prepare('DELETE FROM set_items WHERE id = ?').run('warm')
    expect(await run({ playlistUuid: 'set', action: 'undo', undo: result.undo })).toEqual({
      status: 'conflict'
    })
    expect(reorderSetPlaylistItems('set', ['peak', 'missing'], ['opening', 'peak'])).toBe(false)
    expect(order()).toEqual(['opening', 'peak'])
  })

  it('requires a fresh preview if energy was recalculated by another version with identical scores', async () => {
    const request = await createApplyRequest()
    loadSetSongs.mockImplementationOnce(async () => ({
      scanData: makeSongs().map((song) => ({ ...song, energyAlgorithmVersion: 10 }))
    }))
    expect(await run(request)).toEqual({ status: 'conflict' })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
  })

  it('accepts a dragged preview order and keeps previews independent between windows', async () => {
    const request = await createApplyRequest()
    const another = { sender: {} }
    expect(await ipc.handle.mock.calls[0][1](another, request)).toEqual({ status: 'conflict' })
    const dragged = {
      ...request,
      order: { ...request.order, orderedIds: ['peak', 'warm', 'opening'] },
      blocks: [{ id: 'pair', itemIds: ['peak', 'warm'] }]
    }
    const result = await run(dragged)
    expect(result).toMatchObject({
      status: 'ordered',
      undo: {
        previousIds: ['opening', 'peak', 'warm'],
        orderedIds: ['peak', 'warm', 'opening'],
        previousBlocks: [],
        orderedBlocks: dragged.blocks
      }
    })
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    expect(order()).toEqual(['peak', 'warm', 'opening'])
    const preview = await run({ playlistUuid: 'set', action: 'preview' })
    if (preview.status !== 'preview') throw new Error('expected a preview')
    expect(preview.blocks).toEqual([{ id: 'pair', itemIds: ['peak', 'warm'] }])
    expect(
      await run({
        ...request,
        order: { ...request.order, orderedIds: ['peak', 'warm', 'missing'] }
      })
    ).toEqual({ status: 'conflict' })
    const restore = { playlistUuid: 'set', action: 'undo', undo: result.undo } as const
    expect(await ipc.handle.mock.calls[0][1](another, restore)).toEqual({ status: 'conflict' })
    expect(await run(restore)).toEqual({ status: 'restored' })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    expect(loadSetOrderBlocks('set')).toEqual([])
  })

  it.each(['lock', 'unlock'] as const)(
    'can undo a %s-only apply without changing the order',
    async (op) => {
      const pair = [{ id: 'pair', itemIds: ['peak', 'warm'] }]
      const original = op === 'lock' ? [] : pair
      const next = op === 'lock' ? pair : []
      storeSetOrderBlocks('set', original)
      const request = await createApplyRequest()
      const result = await run({
        ...request,
        order: { previousIds: order(), orderedIds: order() },
        blocks: next
      })
      if (result.status !== 'ordered') throw new Error('expected an undo receipt')
      expect(loadSetOrderBlocks('set')).toEqual(next)
      expect(await run({ playlistUuid: 'set', action: 'undo', undo: result.undo })).toEqual({
        status: 'restored'
      })
      expect(order()).toEqual(request.order.previousIds)
      expect(loadSetOrderBlocks('set')).toEqual(original)
    }
  )

  it('accepts only the last issued receipt, unchanged and once, even for identical orders', async () => {
    const request = await createApplyRequest()
    const result = await run(request)
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    const restore = { playlistUuid: 'set', action: 'undo', undo: result.undo } as const
    const changed = { ...result.undo, previousIds: ['warm', 'peak', 'opening'] }
    expect(await run({ ...restore, undo: changed })).toEqual({ status: 'conflict' })
    const injected = {
      ...result.undo,
      previousBlocks: [{ id: 'other', itemIds: ['peak', 'warm'] }]
    }
    expect(await run({ ...restore, undo: injected })).toEqual({ status: 'conflict' })
    expect(order()).toEqual(request.order.orderedIds)
    expect(await run(restore)).toEqual({ status: 'restored' })
    const repeated = await run(await createApplyRequest())
    if (repeated.status !== 'ordered') throw new Error('expected a new receipt')
    expect(await run(restore)).toEqual({ status: 'conflict' })
    expect(await run({ ...restore, undo: repeated.undo })).toEqual({ status: 'restored' })
    reorderSetPlaylistItems('set', repeated.undo.orderedIds)
    expect(await run({ ...restore, undo: repeated.undo })).toEqual({ status: 'conflict' })
  })

  it('keeps an externally edited lock when undo races the exact load', async () => {
    const request = await createApplyRequest()
    const pair = [{ id: 'pair', itemIds: ['warm', 'peak'] }]
    const result = await run({ ...request, blocks: pair })
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    const other = [{ id: 'external', itemIds: ['warm', 'peak'] }]
    loadSetSongs.mockImplementationOnce(async () => {
      const scanData = makeSongs()
      storeSetOrderBlocks('set', other)
      return { scanData }
    })
    expect(await run({ playlistUuid: 'set', action: 'undo', undo: result.undo })).toEqual({
      status: 'conflict'
    })
    expect(loadSetOrderBlocks('set')).toEqual(other)
    expect(order()).toEqual(request.order.orderedIds)
  })

  it('cleans split locks only on commit and never resurrects them on undo', async () => {
    const split = [{ id: 'split', itemIds: ['opening', 'warm'] }]
    storeSetOrderBlocks('set', split)
    const request = await createApplyRequest()
    expect(readStoredSetOrderBlocks('set')).toEqual(split)
    const result = await run(request)
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    expect(readStoredSetOrderBlocks('set')).toEqual([])
    expect(await run({ playlistUuid: 'set', action: 'undo', undo: result.undo })).toEqual({
      status: 'restored'
    })
    expect(order()).toEqual(request.order.previousIds)
    expect(readStoredSetOrderBlocks('set')).toEqual([])
  })

  it('rolls back the order, locks and viewport together, then allows retrying undo', async () => {
    const original = [{ id: 'first', itemIds: ['opening', 'peak'] }]
    storeSetOrderBlocks('set', original)
    const request = await createApplyRequest()
    const blocks = [{ id: 'second', itemIds: ['opening', 'warm'] }]
    const view = {
      mode: 'raise',
      rowKey: 'warm',
      rowOffset: 45,
      scrollTop: 120,
      scrollLeft: 0
    } as const
    const failLockWrite = () =>
      db.exec(
        "CREATE TRIGGER reject_lock BEFORE INSERT ON set_order_blocks BEGIN SELECT RAISE(ABORT,'write failed'); END"
      )
    failLockWrite()
    expect(await run({ ...request, blocks, view })).toEqual({ status: 'failed' })
    expect(order()).toEqual(request.order.previousIds)
    expect(loadSetOrderBlocks('set')).toEqual(original)
    expect(loadSetAutoOrderView('set')).toBeNull()
    db.exec('DROP TRIGGER reject_lock')
    const result = await run({ ...request, blocks, view })
    if (result.status !== 'ordered') throw new Error('expected an undo receipt')
    const undoView = { ...view, rowKey: 'peak', scrollTop: 51 }
    const restore = {
      playlistUuid: 'set',
      action: 'undo',
      undo: result.undo,
      view: undoView
    } as const
    failLockWrite()
    expect(await run(restore)).toEqual({ status: 'failed' })
    expect(order()).toEqual(request.order.orderedIds)
    expect(loadSetOrderBlocks('set')).toEqual(blocks)
    expect(loadSetAutoOrderView('set')).toMatchObject(view)
    db.exec('DROP TRIGGER reject_lock')
    expect(await run(restore)).toEqual({ status: 'restored' })
    expect(order()).toEqual(request.order.previousIds)
    expect(loadSetOrderBlocks('set')).toEqual(original)
    expect(loadSetAutoOrderView('set')).toMatchObject(undoView)
  })

  it('rejects a different order when the analysis changes after preview', async () => {
    const request = await createApplyRequest()
    loadSetSongs.mockImplementationOnce(async () => ({
      scanData: makeSongs().map((song) =>
        song.setItemId === 'peak' ? { ...song, energyScore: 10 } : song
      )
    }))
    expect(await run(request)).toEqual({ status: 'conflict' })
    expect(order()).toEqual(['opening', 'peak', 'warm'])
  })

  it('treats a locked run as one unit and can lock or unlock it without reordering', async () => {
    db.prepare(
      `INSERT INTO set_order_blocks (playlist_uuid, block_id, item_id)
       VALUES ('set', 'pair', 'peak'), ('set', 'pair', 'warm')`
    ).run()
    const preview = await run({
      playlistUuid: 'set',
      action: 'preview',
      options: { keepFirst: true }
    })
    if (preview.status !== 'preview') throw new Error('expected a preview')
    expect(preview.blocks).toEqual([{ id: 'pair', itemIds: ['peak', 'warm'] }])
    expect(preview.plans.modes.raise.orderedIds).toEqual(['opening', 'peak', 'warm'])
    expect(buildSetAutoOrder(preview.tracks, 'raise', [], { keepFirst: true })).toEqual([
      'opening',
      'warm',
      'peak'
    ])
    expect(order()).toEqual(['opening', 'peak', 'warm'])

    db.prepare('DELETE FROM set_order_blocks').run()
    const saved = await run({
      playlistUuid: 'set',
      action: 'set-blocks',
      op: 'lock',
      itemIds: ['warm', 'peak']
    })
    expect(saved).toMatchObject({ status: 'blocks-updated' })
    if (saved.status !== 'blocks-updated') throw new Error('expected the block to be stored')
    expect(saved.blocks[0]?.itemIds).toEqual(['peak', 'warm'])
    expect(order()).toEqual(['opening', 'peak', 'warm'])
    expect(
      await run({
        playlistUuid: 'set',
        action: 'set-blocks',
        op: 'lock',
        itemIds: ['opening', 'warm']
      })
    ).toEqual({ status: 'rejected' })
    expect(
      (await run({ playlistUuid: 'set', action: 'set-blocks', op: 'unlock', itemIds: ['peak'] }))
        .status
    ).toBe('blocks-updated')
    const cleared = await run({ playlistUuid: 'set', action: 'preview' })
    if (cleared.status !== 'preview') throw new Error('expected a preview')
    expect(cleared.blocks).toEqual([])
    expect(cleared.plans.modes.raise.orderedIds).toEqual(['opening', 'warm', 'peak'])
  })

  it('persists peak/wave modes, priority presets, keepFirst, and keepLast in savedView and validates them on apply', async () => {
    db.exec(`
      INSERT INTO set_items (id, playlist_uuid, file_path, sort_order, created_at_ms)
      VALUES ('build', 'set', 'build.mp3', 4, 4),
             ('closer', 'set', 'closer.mp3', 5, 5);
    `)
    energyById.build = 68
    energyById.closer = 38

    const preview = await run({
      playlistUuid: 'set',
      action: 'preview',
      options: { priority: 'tempoEnergy', keepFirst: true, keepLast: true }
    })
    expect(preview.status).toBe('preview')
    if (preview.status !== 'preview') throw new Error('expected preview')
    expect(preview.plans.modes.peak.orderedIds[0]).toBe('opening')
    expect(preview.plans.modes.peak.orderedIds.at(-1)).toBe('closer')
    expect(preview.plans.modes.wave.orderedIds[0]).toBe('opening')
    expect(preview.plans.modes.wave.orderedIds.at(-1)).toBe('closer')
    expect(preview.plans.modes.peak.orderedIds).not.toEqual(preview.tracks.map((t) => t.setItemId))

    const view = {
      mode: 'peak',
      priority: 'tempoEnergy',
      keepFirst: true,
      keepLast: true,
      rowKey: 'closer',
      rowOffset: 12,
      scrollTop: 64,
      scrollLeft: 0
    } as const

    expect(
      await run({
        playlistUuid: 'set',
        action: 'apply',
        mode: 'peak',
        priority: 'tempoEnergy',
        keepFirst: true,
        keepLast: true,
        order: {
          previousIds: preview.tracks.map((t) => t.setItemId),
          orderedIds: preview.plans.modes.peak.orderedIds
        },
        view
      })
    ).toMatchObject({ status: 'ordered' })

    expect(order()).toEqual(preview.plans.modes.peak.orderedIds)

    const reloaded = await run({ playlistUuid: 'set', action: 'preview' })
    expect(reloaded).toMatchObject({
      status: 'preview',
      savedView: view
    })

    const moodPreview = await run({
      playlistUuid: 'set',
      action: 'preview',
      options: { priority: 'harmonic', keepLast: true, harmonyMode: 'mood' }
    })
    expect(moodPreview).toMatchObject({ status: 'preview' })
    const invalidHarmony = await run({
      playlistUuid: 'set',
      action: 'preview',
      options: { harmonyMode: 'invalid' as unknown as 'auto' }
    })
    expect(invalidHarmony).toEqual({ status: 'failed' })

    delete energyById.build
    delete energyById.closer
  })
})

it('distinguishes a failed SET database read from an empty list for smart playlists', () => {
  expect(listSetItemsByPlaylist('empty', { requireComplete: true })).toEqual([])
  db.exec('DROP TABLE set_items')
  expect(() => listSetItemsByPlaylist('set', { requireComplete: true })).toThrow()
  expect(listSetItemsByPlaylist('set')).toEqual([])
})
