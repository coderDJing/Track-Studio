import { getSetItemCues, saveSetItemCues } from '../services/setItemCues'
import { ipcMain } from 'electron'
import { mainFilePathKey } from '../filePathComparison'
import type { ISongMemoryCue } from '../../types/globals'
import {
  normalizeSongMemoryCueSec,
  removeSongMemoryCue,
  upsertSongMemoryCue,
  upsertSongMemoryCueDefinition
} from '../../shared/memoryCues'
import { upsertMixtapeItemMemoryCuesByFilePath } from '../mixtapeDb'
import { emitSongMemoryCuesUpdated } from '../services/songMemoryCueEvents'
import {
  loadSharedSongMemoryCueDefinition,
  persistSharedSongMemoryCueDefinition
} from '../services/sharedSongMemoryCues'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'

const memoryCueWriteLocks = new Map<string, Promise<unknown>>()

const withSerialMemoryCueWrite = <T>(filePath: string, task: () => Promise<T>): Promise<T> => {
  const key = mainFilePathKey(filePath)
  const previous = memoryCueWriteLocks.get(key) || Promise.resolve()
  const pending = previous.then(task, task)
  memoryCueWriteLocks.set(key, pending)
  void pending
    .finally(() => {
      if (memoryCueWriteLocks.get(key) === pending) {
        memoryCueWriteLocks.delete(key)
      }
    })
    .catch(() => undefined)
  return pending
}

export function registerMemoryCueHandlers() {
  ipcMain.handle(
    'song:get-memory-cues',
    async (
      _event,
      payload?: { setItemId?: string; filePath?: string; preserveAbsent?: boolean }
    ) => {
      const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
      if (!filePath) return []
      if (payload?.setItemId) return getSetItemCues(payload.setItemId, filePath).memoryCues
      const result = await loadSharedSongMemoryCueDefinition(filePath)
      return result?.memoryCues ?? (payload?.preserveAbsent ? null : [])
    }
  )

  ipcMain.handle(
    'song:add-memory-cue',
    async (
      _event,
      payload?: {
        setItemId?: string
        filePath?: string
        sec?: number
        durationSec?: number
        isLoop?: boolean
        loopEndSec?: number
      }
    ) => {
      assertLibraryMergeMutationAllowed()
      const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
      const sec = normalizeSongMemoryCueSec(payload?.sec, payload?.durationSec)
      if (!filePath || sec === null) return { filePath, memoryCues: [] as ISongMemoryCue[] }

      return await withSerialMemoryCueWrite(filePath, async () => {
        const setItemId = payload?.setItemId
        const itemCues = setItemId ? getSetItemCues(setItemId, filePath) : null
        const current = itemCues ?? (await loadSharedSongMemoryCueDefinition(filePath))
        const memoryCues =
          payload?.isLoop &&
          normalizeSongMemoryCueSec(payload?.loopEndSec, payload?.durationSec) !== null
            ? upsertSongMemoryCueDefinition(
                current?.memoryCues,
                {
                  sec,
                  isLoop: true,
                  loopEndSec: payload?.loopEndSec
                },
                payload?.durationSec
              )
            : upsertSongMemoryCue(current?.memoryCues, sec, payload?.durationSec)
        if (setItemId && itemCues) {
          saveSetItemCues(setItemId, { ...itemCues, memoryCues })
          const result = { filePath, setItemId, memoryCues }
          emitSongMemoryCuesUpdated(result)
          return result
        }
        const persisted = (await persistSharedSongMemoryCueDefinition({
          filePath,
          memoryCues
        })) || { filePath, memoryCues }

        upsertMixtapeItemMemoryCuesByFilePath([{ filePath, memoryCues: persisted.memoryCues }])
        emitSongMemoryCuesUpdated(persisted)
        return persisted
      })
    }
  )

  ipcMain.handle(
    'song:delete-memory-cue',
    async (
      _event,
      payload?: {
        setItemId?: string
        filePath?: string
        sec?: number
        durationSec?: number
        isLoop?: boolean
        loopEndSec?: number
      }
    ) => {
      assertLibraryMergeMutationAllowed()
      const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
      const sec = normalizeSongMemoryCueSec(payload?.sec, payload?.durationSec)
      if (!filePath || sec === null) return { filePath, memoryCues: [] as ISongMemoryCue[] }

      const identity =
        payload?.isLoop !== undefined || payload?.loopEndSec !== undefined
          ? { isLoop: payload.isLoop, loopEndSec: payload.loopEndSec }
          : undefined

      return await withSerialMemoryCueWrite(filePath, async () => {
        const setItemId = payload?.setItemId
        const itemCues = setItemId ? getSetItemCues(setItemId, filePath) : null
        const current = itemCues ?? (await loadSharedSongMemoryCueDefinition(filePath))
        const memoryCues = removeSongMemoryCue(
          current?.memoryCues,
          sec,
          payload?.durationSec,
          identity
        )
        if (setItemId && itemCues) {
          saveSetItemCues(setItemId, { ...itemCues, memoryCues })
          const result = { filePath, setItemId, memoryCues }
          emitSongMemoryCuesUpdated(result)
          return result
        }
        const persisted = (await persistSharedSongMemoryCueDefinition({
          filePath,
          memoryCues
        })) || { filePath, memoryCues }

        upsertMixtapeItemMemoryCuesByFilePath([{ filePath, memoryCues: persisted.memoryCues }])
        emitSongMemoryCuesUpdated(persisted)
        return persisted
      })
    }
  )
}
