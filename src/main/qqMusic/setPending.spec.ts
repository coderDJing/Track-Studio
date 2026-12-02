import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { appendQqSet, fulfillQqSet, isQqSetDownloading, resolveQqSetItem } from './setPending'
import { transferCopiedTrackAnalysisCaches } from '../netease/importAnalysisTransfer'
import { QqDownloadError } from './downloadIssue'
type Row = { id: string; playlistUuid: string; filePath: string; analysisJson: string }
const state = vi.hoisted(() => ({ dir: '', rows: [] as Row[], reject: false, version: 1 }))
const mid = '00123456789abc'
vi.mock('../store', () => ({
  default: {
    get databaseDir() {
      return state.dir
    }
  }
}))
vi.mock('../services/appendSetCustodyItems', () => ({
  assertSetCustodyDestination: async (uuid: string) => {
    if (uuid !== 'set' && uuid !== 'second-set') throw Error('invalid')
  }
}))
vi.mock('../services/setCustody', () => ({
  getSetCustodyDirAbs: () => path.join(state.dir, 'custody')
}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../netease/importAnalysisTransfer', () => ({ transferCopiedTrackAnalysisCaches: vi.fn() }))
vi.mock('./session', () => ({
  sessionVersion: () => state.version,
  assertSession: (version: number) => {
    if (version !== state.version) throw Error('changed')
  }
}))
vi.mock('./catalog', () => ({
  selectedTracks: () => [{ mid, title: 'Track', artist: 'Artist', album: 'A', seconds: 65 }],
  listPlaylists: async () => [],
  listTracks: async () => []
}))
vi.mock('./downloads', () => ({
  existingLocalTrack: async () => null,
  storeTrack: async () => {
    if (state.reject) throw new QqDownloadError('unavailable', 'restricted')
    return { filePath: path.join(state.dir, mid + '.mp3') }
  }
}))
vi.mock('../setListDb', () => ({
  appendSetItems: (uuid: string, items: { filePath: string; analysis: object }[]) =>
    items.map((item) => {
      const row = {
        id: String(state.rows.length),
        playlistUuid: uuid,
        filePath: item.filePath,
        analysisJson: JSON.stringify(item.analysis)
      }
      state.rows.push(row)
      return row
    }),
  findSetItemsByFilePath: (file: string) => state.rows.filter((r) => r.filePath === file),
  listSetItemsByIds: (ids: string[]) => state.rows.filter((r) => ids.includes(r.id)),
  updateSetItemFilePath: (id: string, file: string) => {
    state.rows[Number(id)].filePath = file
    return true
  },
  updateSetItemAnalysisSnapshot: (id: string, meta: object) => {
    state.rows[Number(id)].analysisJson = JSON.stringify(meta)
  }
}))
beforeEach(async () => {
  state.dir = await mkdtemp(path.join(tmpdir(), 'qq-set-'))
  state.rows = []
  state.reject = false
  await writeFile(path.join(state.dir, mid + '.mp3'), 'fixture')
})
afterEach(() => rm(state.dir, { recursive: true, force: true }))
it('adds the pending row then keeps the SET playable after removing the download', async () => {
  const notify = vi.fn()
  await appendQqSet('set', 'liked', [mid], notify)
  await vi.waitFor(() => expect(state.rows[0].filePath).not.toMatch(/^qqmusic-pending:/))
  await rm(path.join(state.dir, mid + '.mp3'))
  expect(await readFile(state.rows[0].filePath, 'utf8')).toBe('fixture')
  expect(notify).toHaveBeenCalledWith(['set'])
})
it('keeps a failed item and retries it without inserting a duplicate', async () => {
  state.reject = true
  await appendQqSet('set', 'liked', [mid], vi.fn())
  await vi.waitFor(() =>
    expect(JSON.parse(state.rows[0].analysisJson).neteasePendingStatus).toBe('failed')
  )
  expect(JSON.parse(state.rows[0].analysisJson).qqMusicDownloadIssue).toBe('unavailable')
  const pendingPath = state.rows[0].filePath
  expect(pendingPath).toBe('qqmusic-pending:liked:' + mid)
  expect(isQqSetDownloading(pendingPath)).toBe(false)
  state.reject = false
  const retry = fulfillQqSet(pendingPath, vi.fn())
  expect(isQqSetDownloading(pendingPath)).toBe(true)
  const result = await retry
  expect(result.filePath).toEqual(state.rows[0].filePath)
  expect(JSON.parse(state.rows[0].analysisJson).neteasePendingStatus).toBeUndefined()
  expect(JSON.parse(state.rows[0].analysisJson).qqMusicDownloadIssue).toBeUndefined()
  expect(state.rows).toHaveLength(1)
})
it('rejects a destination other than a SET before inserting anything', async () => {
  await expect(appendQqSet('folder', 'liked', [mid], vi.fn())).rejects.toThrow()
  expect(state.rows).toHaveLength(0)
})

it('resolves the exact row after background completion, even after the source download disappears', async () => {
  const file = 'qqmusic-pending:liked:' + mid
  const notify = vi.fn()
  await appendQqSet('set', 'liked', [mid], notify)
  await fulfillQqSet(file, notify)
  await rm(path.join(state.dir, mid + '.mp3'))
  const [row] = state.rows
  expect(await resolveQqSetItem(file, row.id, notify)).toEqual({ filePath: row.filePath })
  await expect(
    resolveQqSetItem('qqmusic-pending:liked:00123456789xyz', row.id, notify)
  ).rejects.toThrow('变更')
  await rm(row.filePath)
  await expect(resolveQqSetItem(file, row.id, notify)).rejects.toThrow('文件不存在')
  state.rows.length = 0
  await expect(resolveQqSetItem(file, row.id, notify)).rejects.toThrow('移除')
})

it('fulfills a new row of the same song while the previous copy is transferring its analysis', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.mocked(transferCopiedTrackAnalysisCaches).mockImplementationOnce(async () => {
    await gate
    return { attempted: 1, failed: 0 }
  })
  const file = 'qqmusic-pending:liked:' + mid
  const notify = vi.fn()
  await appendQqSet('set', 'liked', [mid], notify)
  const first = fulfillQqSet(file, notify)
  try {
    await vi.waitFor(() => expect(state.rows[0].filePath).not.toBe(file))
    await appendQqSet('second-set', 'liked', [mid], notify)
    await vi.waitFor(() => expect(state.rows[1].filePath).not.toBe(file))
    expect(state.rows.map((row) => row.playlistUuid)).toEqual(['set', 'second-set'])
    expect(await resolveQqSetItem(file, state.rows[1].id, notify)).toEqual({
      filePath: state.rows[1].filePath
    })
  } finally {
    release()
    await first
  }
})
