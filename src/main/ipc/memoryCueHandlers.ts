import { getSetItemCues, saveSetItemCues } from '../services/setItemCues'
import { ipcMain } from 'electron'
import { withCueWriteLock as withSerialMemoryCueWrite } from '../services/cueWriteLock'
import type { ISongMemoryCue } from '../../types/globals'
import {
  normalizeSongMemoryCueSec,
  removeSongMemoryCue,
  setSongActiveLoop,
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
        loopNumerator?: number
        loopDenominator?: number
        activeLoop?: boolean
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
        let memoryCues: ISongMemoryCue[]
        if (payload?.activeLoop !== undefined) {
          if (!payload.isLoop || payload.loopEndSec === undefined)
            throw new Error('无效 Active Loop')
          memoryCues = setSongActiveLoop(
            current?.memoryCues,
            sec,
            payload.loopEndSec,
            payload.activeLoop
          )
        } else {
          memoryCues =
            payload?.isLoop &&
            normalizeSongMemoryCueSec(payload?.loopEndSec, payload?.durationSec) !== null
              ? upsertSongMemoryCueDefinition(
                  current?.memoryCues,
                  {
                    sec,
                    isLoop: true,
                    loopEndSec: payload.loopEndSec,
                    loopNumerator: payload.loopNumerator,
                    loopDenominator: payload.loopDenominator
                  },
                  payload?.durationSec
                )
              : upsertSongMemoryCue(current?.memoryCues, sec, payload?.durationSec)
        }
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
