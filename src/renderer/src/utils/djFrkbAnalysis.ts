import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { promptAndStartTrackReanalysis } from '@renderer/utils/trackReanalysis'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import type { DjFrkbAnalysisSource } from '@shared/djFrkbAnalysis'
import type { ISongInfo } from 'src/types/globals'

/** Rekordbox 本机库保持只读不分析；仅 U 盘（Pioneer / 天龙）开放 FRKB 随盘分析。 */
export const isReadOnlyRekordboxDesktopSource = (
  song: ISongInfo | null | undefined,
  songListUUID?: string | null
): boolean => {
  if (song?.externalSourceKind === 'desktop') return true
  return String(songListUUID || '')
    .trim()
    .toLowerCase()
    .startsWith('desktop:')
}

/** 解析 U 盘（Pioneer / 天龙）曲目的随盘分析来源；非 U 盘曲目返回 null。 */
export const resolveDjFrkbSourceForSong = (
  song: ISongInfo | null | undefined
): DjFrkbAnalysisSource | null => {
  if (!song?.filePath || song.externalSourceKind !== 'usb') return null
  if (song.pioneerUsbSource?.rootPath) {
    return {
      kind: 'usb',
      rootPath: song.pioneerUsbSource.rootPath,
      libraryType: song.pioneerUsbSource.libraryType
    }
  }
  const rootPath = String(song.pioneerDeviceRootPath || song.externalWaveformRootPath || '').trim()
  if (!rootPath) return null
  const analyzePath = String(song.externalAnalyzePath || song.pioneerAnalyzePath || '')
  return {
    kind: 'usb',
    rootPath,
    libraryType: analyzePath.startsWith('engine-dj/') ? 'engineLibrary' : 'deviceLibrary'
  }
}

export const isDjFrkbSong = (song: ISongInfo | null | undefined) =>
  resolveDjFrkbSourceForSong(song) !== null

const sourceKey = (source: DjFrkbAnalysisSource) => `${source.libraryType}:${source.rootPath}`

/** 为 U 盘曲目登记随盘分析上下文；之后的分析结果会落到 <U盘>/.frkb/analysis/。 */
export const prepareDjFrkbAnalysis = async (songs: ISongInfo[], files: string[]) => {
  const fileSet = new Set(files)
  const groups = new Map<string, { source: DjFrkbAnalysisSource; filePaths: string[] }>()
  for (const song of songs) {
    const source = resolveDjFrkbSourceForSong(song)
    if (!source || !fileSet.has(song.filePath)) continue
    const key = sourceKey(source)
    const group = groups.get(key) || { source, filePaths: [] }
    group.filePaths.push(song.filePath)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    const result = (await window.electron.ipcRenderer.invoke(
      'dj-frkb-analysis:prepare',
      toIpcCloneablePayload(group.source),
      group.filePaths
    )) as { ok?: boolean }
    if (result?.ok !== true) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('tracks.djAnalysisPrepareFailed')],
        confirmShow: false
      })
      return false
    }
  }
  return true
}

/** 重新分析可能包含 U 盘曲目的选择：在用户确认后、提交前登记随盘保存上下文。 */
export const startTrackReanalysisWithDjSources = (songs: ISongInfo[]) => {
  const djSongs = songs.filter(isDjFrkbSong)
  return promptAndStartTrackReanalysis(
    songs.map((song) => song.filePath),
    songs,
    djSongs.length ? { beforeStart: (files) => prepareDjFrkbAnalysis(djSongs, files) } : undefined
  )
}

export const hasAnyDjFrkbOverlay = (song: ISongInfo | null | undefined): boolean =>
  Boolean(song?.externalSourceKind === 'usb' && song.frkbAnalysis?.fields?.length)

/** 删除所选曲目在 <U盘>/.frkb/analysis/ 中的 FRKB 覆盖，恢复显示 U 盘原有的设备数据。 */
export async function restoreUsbNativeAnalysisForSongs(songs: ISongInfo[]) {
  const targets = songs.filter(hasAnyDjFrkbOverlay)
  if (!targets.length) return
  const accepted = await confirm({
    title: t('tracks.restoreUsbNativeAnalysis'),
    confirmText: t('common.confirm'),
    content: [t('tracks.restoreUsbNativeAnalysisConfirm', { count: targets.length })],
    confirmOnEnter: false
  })
  if (accepted !== 'confirm') return

  const groups = new Map<string, { source: DjFrkbAnalysisSource; filePaths: string[] }>()
  for (const song of targets) {
    const source = resolveDjFrkbSourceForSong(song)
    if (!source) continue
    const key = sourceKey(source)
    const group = groups.get(key) || { source, filePaths: [] }
    group.filePaths.push(song.filePath)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    await window.electron.ipcRenderer.invoke(
      'dj-frkb-analysis:restore-tracks',
      toIpcCloneablePayload(group.source),
      group.filePaths
    )
    emitter.emit('pioneerUsb/changed', { rootPath: group.source.rootPath })
  }
}
