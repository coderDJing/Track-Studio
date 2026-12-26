// pnpm exec vitest run src/main/ipc/cueTemplateHandlers.spec.ts
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeLibraryDb, initLibraryDb, getLibraryDb } from '../libraryDb'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../libraryCacheDb/songCache'
import {
  loadExternalAnalysisCacheEntry,
  registerExternalAnalysisContext,
  unregisterExternalAnalysisContexts,
  upsertExternalAnalysisCacheEntry
} from '../libraryCacheDb/externalAnalysisCache'
import { findSongListRoot } from '../services/cacheMaintenance'
import { buildLiteSongInfo } from '../services/songInfoLite'
import { getSetItemCues } from '../services/setItemCues'
import store from '../store'
import { createCueTemplate, createCuePosition, createCueRule } from '../../shared/cueTemplates'
import type { CueTarget, CueBatchPreview, CueBatchResult } from '../../shared/cueBatch'
import { cuePair, tagCueOwnership } from '../../shared/cueOwnership'
import { generateCues } from '../../shared/cueGenerator'
import { encodeInterleavedPcmToWavBytes } from '../../shared/audioEditPcm'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import { registerCueTemplateHandlers } from './cueTemplateHandlers'

type Handler = (event: unknown, ...args: unknown[]) => unknown
const handlers = vi.hoisted(() => new Map<string, Handler>())
vi.mock('electron', () => ({
  app: {
    getVersion: () => 'test',
    isPackaged: false,
    isReady: () => true,
    getPath: () => os.tmpdir()
  },
  ipcMain: {
    handle: (name: string, callback: Handler) => handlers.set(name, callback),
    on: vi.fn()
  },
  BrowserWindow: class {
    static getAllWindows() {
      return []
    }
  }
}))
vi.mock('../services/cacheMaintenance', () => ({
  findSongListRoot: vi.fn(async (folder: string) => folder)
}))
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../services/globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
const send = vi.fn()
const event = { sender: { isDestroyed: () => false, send } }
async function invoke<T>(name: string, ...args: unknown[]): Promise<T> {
  return (await handlers.get('song:cue-' + name)!(event, ...args)) as T
}
const template = createCueTemplate('integration', 'Integration')
template.hot[1] = { ...createCueRule(), position: { ...createCuePosition('start'), offset: 2 } }
template.memory = [
  { ...createCueRule(), position: { ...createCuePosition('start'), offset: 4 }, loopBeats: 8 }
]
const request = { template, mode: 'fill' }
const previous = store.databaseDir
let root: string
let folder: string
let filePath: string
// 319.8 seconds of silence, rounded up to 05:20 in the track list.
const audio = encodeInterleavedPcmToWavBytes(new Float32Array(319800), 1000, 1)
async function seed(name: string) {
  const file = path.join(folder, name)
  await fs.writeFile(file, audio)
  const stat = await fs.stat(file)
  const info = {
    ...buildLiteSongInfo(file),
    duration: '05:20',
    bpm: 120,
    firstBeatMs: 0,
    downbeatBeatOffset: 0,
    hotCues: [{ slot: 0, sec: 0, comment: 'User' }],
    analysisOnly: false
  }
  expect(await upsertSongCacheEntry(folder, file, { ...stat, info })).toBe(true)
  return file
}
beforeEach(async () => {
  registerCueTemplateHandlers()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-cue-'))
  folder = path.join(root, 'library', 'demo')
  await fs.mkdir(folder, { recursive: true })
  store.databaseDir = root
  expect(initLibraryDb(root)).toBeTruthy()
  filePath = await seed('track.wav')
})
afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previous
  await fs.rm(root, { recursive: true, force: true })
  vi.restoreAllMocks()
  send.mockReset()
})
async function preview(targets: CueTarget[]) {
  const result = await invoke<CueBatchPreview[]>('batch-preview', request, targets)
  return targets.map((target, i) => ({ ...target, signature: result[i].signature }))
}
const apply = (targets: CueTarget[]) => invoke<CueBatchResult>('batch-apply', request, targets)
const history = () => invoke<{ batchId: string; count: number }>('batch-history')
const undo = async () => invoke<CueBatchResult>('batch-undo', (await history()).batchId)
async function current() {
  const entry = await loadSongCacheEntry(folder, filePath)
  if (!entry) throw new Error('No track')
  return entry
}

it('rechecks the selection, applies both lanes together and undoes from the persisted journal', async () => {
  const targets = await preview([{ filePath }])
  expect(targets[0].signature).toBeTruthy()
  expect((await current()).info.hotCues).toHaveLength(1)
  expect(await apply(targets)).toMatchObject({ changed: 1, failed: 0 })
  const { info } = await current()
  expect(info.hotCues).toMatchObject([{ comment: 'User' }, { slot: 1, sec: 4 }])
  expect(info.memoryCues).toMatchObject([{ sec: 8, loopEndSec: 12 }])
  expect(await apply(targets)).toMatchObject({ skipped: 1 })
  expect(send.mock.calls.at(-1)?.[1]).toMatchObject({ dismiss: true })
  closeLibraryDb()
  initLibraryDb(root)
  expect(await history()).toMatchObject({ count: 1 })
  expect(await undo()).toMatchObject({ changed: 1 })
  expect((await current()).info.hotCues).toMatchObject([{ comment: 'User' }])
  expect((await current()).info.memoryCues).toEqual([])
  expect(await history()).toBeNull()
})

it('places end-relative loops inside the audio even when the display rounds up to a bar', async () => {
  const preset = createCueTemplate('out', 'Outro')
  preset.hot[7] = {
    ...createCueRule(),
    position: { ...createCuePosition('end'), offset: -8 },
    loopBeats: 32
  }
  const options = { ...request, template: preset }
  const [row] = await invoke<CueBatchPreview[]>('batch-preview', options, [{ filePath }])
  expect(row.points).toEqual([{ name: 'H', sec: 302, end: 318 }])
  const result = await invoke<CueBatchResult>('batch-apply', options, [
    { filePath, signature: row.signature }
  ])
  expect(result.changed).toBe(1)
  const { info } = await current()
  expect(info.hotCues?.at(-1)).toMatchObject({ slot: 7, sec: 302, loopEndSec: 318 })
  expect(info.duration).toBe('05:20')
})

it('keeps later manual edits on both apply and undo', async () => {
  const first = await preview([{ filePath }])
  const edit = async (sec: number) => {
    const entry = await current()
    entry.info.hotCues![0].sec = sec
    await upsertSongCacheEntry(folder, filePath, entry)
  }
  await edit(1)
  expect(await apply(first)).toMatchObject({ skipped: 1 })
  expect(await apply(await preview([{ filePath }]))).toMatchObject({ changed: 1 })
  await edit(2)
  expect(await undo()).toMatchObject({ skipped: 1 })
  expect((await current()).info.hotCues![0].sec).toBe(2)
})

it('refuses a stale undo confirmation after a different batch takes its place', async () => {
  await apply(await preview([{ filePath }]))
  const initial = await history()
  const other = await seed('other.wav')
  await apply(await preview([{ filePath: other }]))
  await expect(invoke('batch-undo', initial.batchId)).rejects.toThrow('Cue batch changed')
  expect(await undo()).toMatchObject({ changed: 1 })
  expect((await current()).info.hotCues).toHaveLength(2)
})

it('does not write after a file changes on disk and isolates failures in mixed selections', async () => {
  const other = await seed('other.wav')
  const targets = await preview([{ filePath }, { filePath: other }])
  await fs.appendFile(filePath, 'new data')
  expect(await apply(targets)).toMatchObject({ changed: 1, failed: 1 })
  expect((await current()).info.hotCues).toHaveLength(1)
  expect(await history()).toMatchObject({ count: 1 })
})

it('does not merge a different playlist into the source row during preview, apply or undo', async () => {
  const db = getLibraryDb()!
  const entry = await current()
  const source = { ...entry.info, songStructure: { durationSec: 319.8, sections: [] } }
  const other = {
    ...source,
    key: '9A',
    songStructure: { durationSec: 310, sections: [] },
    hotCues: [{ slot: 1, sec: 99, comment: 'Other playlist' }]
  }
  db.prepare('UPDATE song_cache SET info_json=?').run(JSON.stringify(source))
  db.prepare(
    "INSERT INTO song_cache (list_root,file_path,size,mtime_ms,info_json) VALUES ('other',?,?,?,?)"
  ).run(filePath, entry.size, entry.mtimeMs, JSON.stringify(other))
  const snapshot = () => db.prepare('SELECT * FROM song_cache ORDER BY list_root').all()
  const original = snapshot()
  const targets = await preview([{ filePath }])
  expect(snapshot()).toEqual(original)
  expect(targets[0].signature).toBeTruthy()
  expect(await apply(targets)).toMatchObject({ changed: 1 })
  const readSource = () => {
    const row = db
      .prepare<{ info_json: string }>("SELECT info_json FROM song_cache WHERE list_root!='other'")
      .get()
    return JSON.parse(row!.info_json)
  }
  expect(readSource().songStructure).toEqual(source.songStructure)
  expect(readSource().hotCues).toMatchObject([{ comment: 'User' }, { slot: 1, sec: 4 }])
  expect(await undo()).toMatchObject({ changed: 1 })
  expect(readSource().songStructure).toEqual(source.songStructure)
  expect(cuePair(readSource())).toEqual(cuePair(entry.info))
})

it('rejects a stale external track without evicting its cached analysis during preview', async () => {
  const context = registerExternalAnalysisContext({
    sourceKind: 'external-playback',
    sourceId: 'test',
    rootPath: folder,
    relativePath: 'track.wav',
    filePath
  })
  try {
    const entry = await current()
    expect(await upsertExternalAnalysisCacheEntry(context, entry, entry.info)).toBe(true)
    const before = await loadExternalAnalysisCacheEntry(context)
    expect(before).toBeTruthy()
    await fs.appendFile(filePath, 'changed')
    vi.mocked(findSongListRoot).mockResolvedValueOnce(null)
    const [row] = await invoke<CueBatchPreview[]>('batch-preview', request, [{ filePath }])
    expect(await loadExternalAnalysisCacheEntry(context)).toEqual(before)
    expect(row.status).toBe('unavailable')
  } finally {
    unregisterExternalAnalysisContexts(filePath)
  }
})

it('scopes a SET write to the selected occurrence and restores it separately', async () => {
  const db = getLibraryDb()!
  db.exec("INSERT INTO library_nodes (uuid, dir_name, node_type) VALUES ('set','Demo','setList')")
  const insert = db.prepare(
    "INSERT INTO set_items (id,playlist_uuid,file_path,sort_order,created_at_ms,analysis_json) VALUES (?,'set',?,?,1,?)"
  )
  for (const i of [1, 2]) insert.run(String(i), filePath, i, JSON.stringify({ setCues: cuePair() }))
  const rows = await preview([{ filePath, setItemId: '1' }])
  expect(await apply(rows)).toMatchObject({ changed: 1 })
  expect(getSetItemCues('1', filePath).memoryCues).toHaveLength(1)
  expect(getSetItemCues('2', filePath).memoryCues).toHaveLength(0)
  expect((await current()).info.memoryCues).toBeUndefined()
  expect(await undo()).toMatchObject({ changed: 1 })
  expect(getSetItemCues('1', filePath).hotCues).toEqual([])
})

it('uses the verified analysis from a second playlist for a SET preview', async () => {
  const db = getLibraryDb()!
  db.exec("INSERT INTO library_nodes (uuid, dir_name, node_type) VALUES ('set','Demo','setList')")
  db.prepare(
    "INSERT INTO set_items (id,playlist_uuid,file_path,sort_order,created_at_ms,analysis_json) VALUES ('1','set',?,1,1,?)"
  ).run(filePath, JSON.stringify({ setCues: cuePair() }))
  const entry = await current()
  const display = { ...entry.info }
  delete display.bpm
  delete display.firstBeatMs
  delete display.downbeatBeatOffset
  delete display.beatGridMap
  db.prepare('UPDATE song_cache SET info_json=?').run(JSON.stringify(display))
  const analysis = {
    ...buildLiteSongInfo(filePath),
    beatGridMap: createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'manual'
    })
  }
  db.prepare(
    "INSERT INTO song_cache (list_root,file_path,size,mtime_ms,info_json) VALUES ('other',?,?,?,?)"
  ).run(filePath, entry.size, entry.mtimeMs, JSON.stringify(analysis))
  const targets = [{ filePath, setItemId: '1' }]
  const [row] = await invoke<CueBatchPreview[]>('batch-preview', request, targets)
  expect(row.points).toContainEqual({ name: 'B', sec: 4, end: undefined })
  db.exec("UPDATE song_cache SET size=size+1 WHERE list_root='other'")
  const [changed] = await invoke<CueBatchPreview[]>('batch-preview', request, targets)
  expect(changed).toMatchObject({ status: 'missing', missing: ['grid'] })
})

it('rejects a different file at the preview path even after a rescan with identical cues', async () => {
  const song = (await current()).info
  const before = cuePair(song)
  const after = tagCueOwnership(generateCues({ song, template }))
  const signature = await invoke<string>('template-signature', { filePath })
  await fs.appendFile(filePath, 'replacement')
  const stat = await fs.stat(filePath)
  expect(await upsertSongCacheEntry(folder, filePath, { ...stat, info: song })).toBe(true)
  await expect(invoke('template-apply', { filePath, signature, before, after })).rejects.toThrow(
    'Cue preview changed'
  )
  expect(cuePair((await current()).info)).toEqual(before)
})

it('only accepts additive deck changes based on the current original cues', async () => {
  const song = (await current()).info
  const before = cuePair(song)
  const after = tagCueOwnership(generateCues({ song, template }))
  const signature = await invoke<string>('template-signature', { filePath })
  const write = { filePath, signature, before, after }
  await expect(invoke('template-apply', { ...write, after: cuePair() })).rejects.toThrow()
  await expect(invoke('template-apply', write)).resolves.toMatchObject({
    memoryCues: [{ sec: 8 }]
  })
  await expect(invoke('template-apply', write)).rejects.toThrow()
  expect(await history()).toBeNull()
})

it('cancellation stops between tracks and keeps an undoable partial batch', async () => {
  const other = await seed('next.wav')
  send.mockImplementationOnce((_channel, payload) => {
    void invoke('batch-cancel', payload.id)
  })
  const rows = await preview([{ filePath }, { filePath: other }])
  expect(await apply(rows)).toMatchObject({ changed: 1, canceled: true })
  expect(await undo()).toMatchObject({ changed: 1 })
})
