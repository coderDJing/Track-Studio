import { app, ipcMain } from 'electron'
import path = require('path')
import fs = require('fs-extra')
import store from '../store'
import { log } from '../log'
import mainWindow from '../window/mainWindow'
import {
  SONG_CART_PATHS_MOVED_EVENT,
  createEmptySongCartState,
  normalizeSongCartState,
  type SongCartPathsMovedPayload,
  type SongCartState
} from '../../shared/songCart'
import { normalizeFilePathForComparison } from '../../shared/filePathComparison'

/**
 * 全局歌曲购物车的落盘。
 *
 * 条目引用的是当前曲库里的文件，切换曲库后这些引用全部失效，所以按曲库目录分开保存，
 * 切回原曲库时购物车原样恢复。
 */
type SongCartFile = {
  version: 1
  carts: Record<string, SongCartState>
}

const storeFile = () => path.join(app.getPath('userData'), 'song-cart.json')

const resolveLibraryKey = () =>
  normalizeFilePathForComparison(String(store.databaseDir || ''), process.platform === 'win32')

const readCartFile = async (): Promise<SongCartFile> => {
  try {
    const raw: unknown = await fs.readJson(storeFile())
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { version: 1, carts: {} }
    const carts = (raw as { carts?: unknown }).carts
    if (!carts || typeof carts !== 'object' || Array.isArray(carts))
      return { version: 1, carts: {} }
    const normalized: Record<string, SongCartState> = {}
    for (const [key, value] of Object.entries(carts as Record<string, unknown>)) {
      normalized[key] = normalizeSongCartState(value)
    }
    return { version: 1, carts: normalized }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (code !== 'ENOENT') log.error('[song-cart] read failed', error)
    return { version: 1, carts: {} }
  }
}

const writeCartFile = async (data: SongCartFile) => {
  const target = storeFile()
  const temp = `${target}.${process.pid}.tmp`
  await fs.ensureDir(path.dirname(target))
  await fs.writeJson(temp, data)
  await fs.move(temp, target, { overwrite: true })
}

// 连续保存串行执行，后一次写入总是覆盖前一次，避免并发写同一个临时文件。
let writeQueue: Promise<void> = Promise.resolve()

const saveCartState = (libraryKey: string, state: SongCartState) => {
  writeQueue = writeQueue
    .catch(() => undefined)
    .then(async () => {
      const file = await readCartFile()
      file.carts[libraryKey] = state
      await writeCartFile(file)
    })
  return writeQueue
}

export function registerSongCartHandlers() {
  ipcMain.handle('song-cart:load', async (): Promise<SongCartState> => {
    const libraryKey = resolveLibraryKey()
    if (!libraryKey) return createEmptySongCartState()
    await writeQueue.catch(() => undefined)
    const file = await readCartFile()
    return file.carts[libraryKey] ?? createEmptySongCartState()
  })

  ipcMain.handle('song-cart:save', async (_event, payload: unknown): Promise<boolean> => {
    const libraryKey = resolveLibraryKey()
    if (!libraryKey) return false
    try {
      await saveCartState(libraryKey, normalizeSongCartState(payload))
      return true
    } catch (error) {
      log.error('[song-cart] save failed', error)
      return false
    }
  })
}

/** 文件被移动或移入回收站后通知 renderer，购物车跟着更新路径，不让条目失效。 */
export function broadcastSongCartPathsMoved(payload: SongCartPathsMovedPayload) {
  if (!payload.entries.length) return
  try {
    mainWindow.instance?.webContents.send(SONG_CART_PATHS_MOVED_EVENT, payload)
  } catch (error) {
    log.error('[song-cart] broadcast paths moved failed', error)
  }
}
