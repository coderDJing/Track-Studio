// Run: pnpm exec vitest run src/main/services/screeningUndoOrder.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { initLibraryDb, closeLibraryDb } from '../libraryDb'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../libraryCacheDb'
import store from '../store'
import { buildLiteSongInfo } from './songInfoLite'
import {
  compactSongListTrackNumbers,
  waitForPlaylistTrackNumberWrites
} from './playlistTrackNumbers'
import { captureScreeningOrder, restoreScreeningOrder } from './screeningUndoOrder'

vi.mock('./songCacheReadWorker', async () => {
  const { readSongCacheRows } = await import('../libraryCacheDb/songCacheRead')
  return { readSongCacheOffMainThread: readSongCacheRows }
})

let root: string
let playlist: string
const previousRoot = store.databaseDir
const previousExtensions = store.settingConfig.audioExt

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-undo-order-'))
  playlist = path.join(root, 'library', 'FilterLibrary', 'inbox')
  await fs.mkdir(playlist, { recursive: true })
  store.databaseDir = root
  store.settingConfig.audioExt = ['.mp3']
  expect(initLibraryDb(root)).not.toBeNull()
})

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousRoot
  store.settingConfig.audioExt = previousExtensions
  await fs.rm(root, { recursive: true, force: true })
})

async function putSong(name: string, playlistTrackNumber: number, addedAtMs?: number) {
  const filePath = path.join(playlist, name + '.mp3')
  await fs.writeFile(filePath, 'audio')
  const { size, mtimeMs } = await fs.stat(filePath)
  const info = {
    ...buildLiteSongInfo(filePath),
    playlistTrackNumber,
    addedAtMs,
    title: name,
    hotCues: [{ slot: 0, sec: 12 }]
  }
  expect(await upsertSongCacheEntry(playlist, filePath, { size, mtimeMs, info })).toBe(true)
  return filePath
}

async function position(filePath: string) {
  return (await loadSongCacheEntry(playlist, filePath))?.info.playlistTrackNumber
}

it('撤销前等待原歌单后台整理，按原位置插回并保留加入时间和迁回的 Cue', async () => {
  const first = await putSong('Z', 1)
  const restored = await putSong('A', 2, 1710000000000)
  const last = await putSong('B', 3)
  const order = await captureScreeningOrder(playlist, restored)
  await fs.unlink(restored)
  const pending = compactSongListTrackNumbers(playlist)
  await waitForPlaylistTrackNumberWrites(playlist)
  expect(await position(last)).toBe(2)
  await pending
  await putSong('A', 1, 1720000000000)
  expect(await restoreScreeningOrder(playlist, restored, order)).toBe(2)
  expect(await Promise.all([first, restored, last].map(position))).toEqual([1, 2, 3])
  expect((await loadSongCacheEntry(playlist, restored))?.info).toMatchObject({
    addedAtMs: 1710000000000,
    hotCues: [{ slot: 0, sec: 12 }]
  })
})

it('连续移歌优先使用已整理序号，原来没有加入时间则清除新时间', async () => {
  const restored = await putSong('C', 3)
  const following = await putSong('A', 4)
  const order = await captureScreeningOrder(playlist, restored, 1)
  await putSong('C', 7, 1720000000000)
  const undo = restoreScreeningOrder(playlist, restored, order)
  const compact = compactSongListTrackNumbers(playlist)
  expect(await undo).toBe(1)
  await compact
  expect(await position(following)).toBe(2)
  expect((await loadSongCacheEntry(playlist, restored))?.info.addedAtMs).toBeUndefined()
})

it('曲目数量变化后返回实际序号，没有原文件时拒绝写入', async () => {
  const file = await putSong('A', 5)
  const order = await captureScreeningOrder(playlist, file)
  expect(await restoreScreeningOrder(playlist, file, order)).toBe(1)
  await fs.unlink(file)
  await expect(restoreScreeningOrder(playlist, file, order)).rejects.toThrow('不在原歌单中')
  expect(await position(file)).toBe(1)
})

it('没有原序号时按数字文件名排序，不借用精选库的序号', async () => {
  const file = await putSong('Track10', 1)
  const earlier = await putSong('Track2', 2)
  expect(await restoreScreeningOrder(playlist, file, {})).toBe(2)
  expect(await position(earlier)).toBe(1)
})
