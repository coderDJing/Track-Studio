import confirm from '@renderer/components/confirmDialog'
import openDjFrkbWriteBackDialog, {
  type DjFrkbCommentTagConfigMap,
  type DjFrkbWriteBackTargetLibrary
} from '@renderer/components/djFrkbWriteBackDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { RendererFilePathSet, rendererFilePathKey } from '@renderer/utils/filePathComparison'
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
import {
  DJ_FRKB_COMMENT_TAG_DEFINITIONS,
  buildFrkbCommentTagForSong,
  createDefaultDjFrkbCommentTagConfig,
  measureMergedFrkbCommentForSong
} from '@shared/djFrkbCommentTags'
import { resolveCanonicalClassicKey } from '@shared/keyDisplay'
import type { UsbGridSnapshot } from '@shared/pioneerUsbGrid'
import type { ISongInfo } from 'src/types/globals'

const ALL_ENABLED_COMMENT_TAGS: DjFrkbCommentTagConfigMap = (() => {
  const defaults = createDefaultDjFrkbCommentTagConfig()
  for (const def of DJ_FRKB_COMMENT_TAG_DEFINITIONS) {
    defaults[def.id] = { ...defaults[def.id], enabled: true }
  }
  return defaults
})()

let writeBackInFlight = false

const hasAnyCommentCapableFrkbData = (song: ISongInfo): boolean => {
  if (
    !hasDjFrkbAnalysisField(song, 'energy') &&
    !hasDjFrkbAnalysisField(song, 'structure') &&
    !hasDjFrkbAnalysisField(song, 'key') &&
    !hasDjFrkbAnalysisField(song, 'grid')
  ) {
    return false
  }
  return Boolean(buildFrkbCommentTagForSong(song, ALL_ENABLED_COMMENT_TAGS))
}

export const resolveWritableFrkbFields = (song: ISongInfo): DjFrkbWriteBackField[] => {
  if (!isEditablePioneerUsbSong(song)) return []
  const fields: DjFrkbWriteBackField[] = []
  if (hasDjFrkbAnalysisField(song, 'grid') && song.beatGridMap) fields.push('grid')
  const key = String(song.key || '').trim()
  if (hasDjFrkbAnalysisField(song, 'key') && key && resolveCanonicalClassicKey(key)) {
    fields.push('key')
  }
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
      ? await requestPioneerUsbSongEdit(
          song,
          {
            kind: 'replace-grid',
            beatGridMap: toIpcCloneablePayload(song.beatGridMap!)
          },
          { emitChanged: false }
        )
      : await (async () => {
          const snapshot = (await window.electron.ipcRenderer.invoke(
            'pioneer-device-library:inspect-grid',
            toIpcCloneablePayload(source),
            song.filePath
          )) as UsbGridSnapshot
          const entries = beatGridMapV2ToRekordboxEntries(song.beatGridMap, snapshot.durationMs)
          if (!entries.length) throw new Error(t('tracks.writeFrkbAnalysisNothing'))
          return requestPioneerUsbSongEdit(
            song,
            {
              kind: 'shift-grid',
              offsetMs: 0,
              plan: {
                revision: snapshot.revision,
                commands: [{ type: 'replace', positionMs: 0, entries }]
              }
            },
            { emitChanged: false }
          )
        })()
  if (!result) throw new CanceledError()
}

const writeKey = async (song: ISongInfo) => {
  const result = await requestPioneerUsbSongEdit(
    song,
    {
      kind: 'set-key',
      key: String(song.key || '').trim()
    },
    { emitChanged: false }
  )
  if (!result) throw new CanceledError()
}

const writeCommentTags = async (song: ISongInfo, commentTags: DjFrkbCommentTagConfigMap) => {
  const measured = measureMergedFrkbCommentForSong(song, commentTags)
  if (!measured || measured.exceedsLimit || !measured.tagBlock) return false
  const result = await requestPioneerUsbSongEdit(
    song,
    {
      kind: 'set-energy-comment',
      commentTag: measured.tagBlock
    },
    { emitChanged: false }
  )
  if (!result) throw new CanceledError()
  return true
}

const deduplicateUsbSongs = (songs: readonly ISongInfo[]): ISongInfo[] => {
  const seen = new Set<string>()
  const unique: ISongInfo[] = []
  for (const song of songs) {
    const source = song.pioneerUsbSource
    if (!source?.rootPath) continue
    const key = `${rendererFilePathKey(source.rootPath)}|${source.libraryType}|${source.trackId}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(song)
  }
  return unique
}

/**
 * 弹窗勾选后把所选 FRKB 分析项写入当前 U 盘的 CDJ / 天龙原生数据。
 * 网格与调性写入成功后从 .frkb/analysis/ 移除对应副本；能量与段落完整明细继续保留在 .frkb/analysis/。
 */
export async function writeFrkbAnalysisToUsb(songs: ISongInfo[]) {
  if (writeBackInFlight) return
  writeBackInFlight = true
  const runtime = useRuntimeStore()
  try {
    const uniqueSongs = deduplicateUsbSongs(songs)
    const analyzed = uniqueSongs
      .map((song) => ({ song, fields: resolveWritableFrkbFields(song) }))
      .filter((item) => item.fields.length > 0)
    const counts = {
      grid: analyzed.filter((item) => item.fields.includes('grid')).length,
      key: analyzed.filter((item) => item.fields.includes('key')).length
    }
    const commentSongs = analyzed
      .filter((item) => item.fields.includes('energyComment'))
      .map((item) => item.song)
    const targetLibrary = resolveDjFrkbWriteBackTargetLibrary(uniqueSongs)
    const dialogTitle = t(resolveDjFrkbWriteBackMenuLabelKey(uniqueSongs))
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

    let skippedOverflow = 0
    const targets = analyzed
      .map(({ song, fields }) => {
        const nextFields = fields.filter((field) => {
          if (field === 'grid') return chosen.grid
          if (field === 'key') return chosen.key
          if (field === 'energyComment' && chosen.energyComment) {
            const measured = measureMergedFrkbCommentForSong(song, chosen.commentTags)
            if (!measured) return false
            if (measured.exceedsLimit) {
              skippedOverflow += 1
              return false
            }
            return Boolean(measured.tagBlock)
          }
          return false
        })
        return { song, fields: nextFields }
      })
      .filter((item) => item.fields.length > 0)
    if (!targets.length) {
      if (skippedOverflow > 0) {
        await confirm({
          title: dialogTitle,
          content: [t('tracks.writeFrkbAnalysisSkippedOverflow', { count: skippedOverflow })],
          confirmShow: false
        })
      }
      return
    }

    if (runtime.isProgressing) {
      await confirm({
        title: dialogTitle,
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }

    let done = 0
    let dropFailedCount = 0
    const failures: string[] = []
    const roots = new RendererFilePathSet()
    const rootPaths: string[] = []
    let canceled = false

    runtime.isProgressing = true
    try {
      for (const { song, fields } of targets) {
        const written: DjFrkbWriteBackField[] = []
        const droppable: Array<'grid' | 'key'> = []
        let trackFailed = false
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
          if (error instanceof CanceledError) {
            canceled = true
          } else {
            trackFailed = true
            failures.push(
              `${song.title || song.fileName}: ${error instanceof Error ? error.message : String(error)}`
            )
          }
        }
        if (written.length) {
          if (!trackFailed) done += 1
          const rootPath = song.pioneerUsbSource!.rootPath
          if (!roots.has(rootPath)) {
            roots.add(rootPath)
            rootPaths.push(rootPath)
          }
          if (droppable.length) {
            try {
              const dropResult = (await window.electron.ipcRenderer.invoke(
                'dj-frkb-analysis:drop-fields',
                toIpcCloneablePayload(resolveDjFrkbSourceForSong(song)),
                song.filePath,
                droppable
              )) as { ok?: boolean } | null
              if (dropResult?.ok !== true) dropFailedCount += 1
            } catch (error) {
              console.error('[djFrkbWriteBack] drop fields failed', error)
              dropFailedCount += 1
            }
          }
        }
        if (canceled) break
      }
    } finally {
      runtime.isProgressing = false
    }

    for (const rootPath of rootPaths) emitter.emit('pioneerUsb/changed', { rootPath })
    if (canceled && !done && !failures.length && !skippedOverflow && !dropFailedCount) return
    const content = failures.length
      ? [
          t('tracks.writeFrkbAnalysisPartial', { done, failed: failures.length }),
          t('tracks.writeFrkbAnalysisFailedDetail', { error: failures[0] })
        ]
      : [t('tracks.writeFrkbAnalysisDone', { count: done })]
    if (skippedOverflow > 0) {
      content.push(t('tracks.writeFrkbAnalysisSkippedOverflow', { count: skippedOverflow }))
    }
    if (dropFailedCount > 0) {
      content.push(t('tracks.writeFrkbAnalysisDropFieldsFailed', { count: dropFailedCount }))
    }
    if (canceled) {
      content.push(t('tracks.writeFrkbAnalysisCanceled'))
    }
    await confirm({
      title: dialogTitle,
      content,
      confirmShow: false,
      canCopyText: failures.length > 0
    })
  } finally {
    writeBackInFlight = false
  }
}
