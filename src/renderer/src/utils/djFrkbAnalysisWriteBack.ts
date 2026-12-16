import confirm from '@renderer/components/confirmDialog'
import openDjFrkbWriteBackDialog, {
  type DjFrkbCommentTagConfigMap,
  type DjFrkbWriteBackTargetLibrary
} from '@renderer/components/djFrkbWriteBackDialog'
import emitter from '@renderer/utils/mitt'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import { resolveDjFrkbSourceForSong } from '@renderer/utils/djFrkbAnalysis'
import {
  isEditablePioneerUsbSong,
  requestPioneerUsbSongEdit
} from '@renderer/utils/pioneerUsbEditing'
import { t } from '@renderer/utils/translate'
import {
  beatGridMapV2ToRekordboxEntries,
  hasDjFrkbAnalysisField,
  type DjFrkbWriteBackField
} from '@shared/djFrkbAnalysis'
import { buildFrkbCommentTagForSong } from '@shared/djFrkbCommentTags'
import type { UsbGridSnapshot } from '@shared/pioneerUsbGrid'
import type { ISongInfo } from 'src/types/globals'

const hasAnyCommentCapableFrkbData = (song: ISongInfo): boolean =>
  Boolean(
    hasDjFrkbAnalysisField(song, 'energy') ||
    hasDjFrkbAnalysisField(song, 'structure') ||
    hasDjFrkbAnalysisField(song, 'key') ||
    hasDjFrkbAnalysisField(song, 'grid')
  )

export const resolveWritableFrkbFields = (song: ISongInfo): DjFrkbWriteBackField[] => {
  if (!isEditablePioneerUsbSong(song)) return []
  const fields: DjFrkbWriteBackField[] = []
  if (hasDjFrkbAnalysisField(song, 'grid') && song.beatGridMap) fields.push('grid')
  const key = String(song.key || '').trim()
  if (hasDjFrkbAnalysisField(song, 'key') && key && key !== 'o') fields.push('key')
  if (hasAnyCommentCapableFrkbData(song)) {
    fields.push('energyComment')
  }
  return fields
}

export const canWriteFrkbAnalysisToUsb = (song: ISongInfo) =>
  resolveWritableFrkbFields(song).length > 0

export const resolveDjFrkbWriteBackTargetLibrary = (
  songs: readonly ISongInfo[]
): DjFrkbWriteBackTargetLibrary => {
  const editable = songs.filter(isEditablePioneerUsbSong)
  const pool = editable.length ? editable : songs
  let hasEngine = false
  let hasRekordbox = false
  for (const song of pool) {
    if (song.pioneerUsbSource?.libraryType === 'engineLibrary') hasEngine = true
    else if (song.pioneerUsbSource?.libraryType) hasRekordbox = true
  }
  if (hasEngine && !hasRekordbox) return 'engineDj'
  if (hasRekordbox && !hasEngine) return 'rekordbox'
  return 'mixed'
}

export const resolveDjFrkbWriteBackMenuLabelKey = (songs: readonly ISongInfo[]): string => {
  const target = resolveDjFrkbWriteBackTargetLibrary(songs)
  if (target === 'engineDj') return 'tracks.writeFrkbToEngineUsb'
  if (target === 'rekordbox') return 'tracks.writeFrkbToCdjUsb'
  return 'tracks.writeFrkbAnalysisToDevice'
}

class CanceledError extends Error {}

const writeGrid = async (song: ISongInfo) => {
  const source = song.pioneerUsbSource!
  const result =
    source.libraryType === 'engineLibrary'
      ? await requestPioneerUsbSongEdit(song, {
          kind: 'replace-grid',
          beatGridMap: toIpcCloneablePayload(song.beatGridMap!)
        })
      : await (async () => {
          const snapshot = (await window.electron.ipcRenderer.invoke(
            'pioneer-device-library:inspect-grid',
            toIpcCloneablePayload(source),
            song.filePath
          )) as UsbGridSnapshot
          const entries = beatGridMapV2ToRekordboxEntries(song.beatGridMap, snapshot.durationMs)
          if (!entries.length) throw new Error(t('tracks.writeFrkbAnalysisNothing'))
          return requestPioneerUsbSongEdit(song, {
            kind: 'shift-grid',
            offsetMs: 0,
            plan: {
              revision: snapshot.revision,
              commands: [{ type: 'replace', positionMs: 0, entries }]
            }
          })
        })()
  if (!result) throw new CanceledError()
}

const writeKey = async (song: ISongInfo) => {
  const result = await requestPioneerUsbSongEdit(song, {
    kind: 'set-key',
    key: String(song.key || '').trim()
  })
  if (!result) throw new CanceledError()
}

const writeCommentTags = async (song: ISongInfo, commentTags: DjFrkbCommentTagConfigMap) => {
  const commentTag = buildFrkbCommentTagForSong(song, commentTags)
  if (!commentTag) return false
  const result = await requestPioneerUsbSongEdit(song, {
    kind: 'set-energy-comment',
    commentTag
  })
  if (!result) throw new CanceledError()
  return true
}

/**
 * 弹窗勾选后把所选 FRKB 分析项写入当前 U 盘的 CDJ / 天龙原生数据。
 * 网格与调性写入成功后从 .frkb/analysis/ 移除对应副本；能量与段落完整明细继续保留在 .frkb/analysis/。
 */
export async function writeFrkbAnalysisToUsb(songs: ISongInfo[]) {
  const analyzed = songs
    .map((song) => ({ song, fields: resolveWritableFrkbFields(song) }))
    .filter((item) => item.fields.length > 0)
  const counts = {
    grid: analyzed.filter((item) => item.fields.includes('grid')).length,
    key: analyzed.filter((item) => item.fields.includes('key')).length
  }
  const commentSongs = analyzed
    .filter((item) => item.fields.includes('energyComment'))
    .map((item) => item.song)
  const targetLibrary = resolveDjFrkbWriteBackTargetLibrary(songs)
  const dialogTitle = t(resolveDjFrkbWriteBackMenuLabelKey(songs))
  if (!analyzed.length) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('tracks.writeFrkbAnalysisNothing')],
      confirmShow: false
    })
    return
  }

  const chosen = await openDjFrkbWriteBackDialog({
    totalCount: analyzed.length,
    targetLibrary,
    counts,
    commentSongs
  })
  if (!chosen) return

  const targets = analyzed
    .map(({ song, fields }) => {
      const nextFields = fields.filter(
        (field) =>
          (field === 'grid' && chosen.grid) ||
          (field === 'key' && chosen.key) ||
          (field === 'energyComment' &&
            chosen.energyComment &&
            Boolean(buildFrkbCommentTagForSong(song, chosen.commentTags)))
      )
      return { song, fields: nextFields }
    })
    .filter((item) => item.fields.length > 0)
  if (!targets.length) return

  let done = 0
  const failures: string[] = []
  const roots = new Set<string>()
  let canceled = false

  for (const { song, fields } of targets) {
    const written: DjFrkbWriteBackField[] = []
    const droppable: Array<'grid' | 'key'> = []
    try {
      if (fields.includes('grid')) {
        await writeGrid(song)
        written.push('grid')
        droppable.push('grid')
      }
      if (fields.includes('key')) {
        await writeKey(song)
        written.push('key')
        droppable.push('key')
      }
      if (fields.includes('energyComment')) {
        if (await writeCommentTags(song, chosen.commentTags)) {
          written.push('energyComment')
        }
      }
    } catch (error) {
      if (error instanceof CanceledError) canceled = true
      else {
        failures.push(
          `${song.title || song.fileName}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
    if (written.length) {
      done += 1
      roots.add(song.pioneerUsbSource!.rootPath)
      if (droppable.length) {
        await window.electron.ipcRenderer.invoke(
          'dj-frkb-analysis:drop-fields',
          toIpcCloneablePayload(resolveDjFrkbSourceForSong(song)),
          song.filePath,
          droppable
        )
      }
    }
    if (canceled) break
  }

  for (const rootPath of roots) emitter.emit('pioneerUsb/changed', { rootPath })
  if (canceled && !done && !failures.length) return
  await confirm({
    title: dialogTitle,
    content: failures.length
      ? [
          t('tracks.writeFrkbAnalysisPartial', { done, failed: failures.length }),
          t('tracks.writeFrkbAnalysisFailedDetail', { error: failures[0] })
        ]
      : [t('tracks.writeFrkbAnalysisDone', { count: done })],
    confirmShow: false,
    canCopyText: failures.length > 0
  })
}
