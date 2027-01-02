import libraryUtils from '@renderer/utils/libraryUtils'
import { arrangeLibraryMenu } from '@renderer/components/libraryMenuLayout'
import { collectFilesForAudioConvert } from '@renderer/utils/audioConvertActions'
import { collectMissingAnalysisFilesFromSongs } from '@renderer/utils/manualKeyAnalysis'
import { t } from '@renderer/utils/translate'
import { isNeteaseVirtualUuid } from '@shared/netease'
import { mapMixtapeSnapshotToSongInfo } from '@renderer/composables/mixtape/mixtapeSnapshotSongMapper'
import type { MixtapeAppendSourceEntry } from '@renderer/utils/mixtapePlaylistAppend'
import type { IBatchRenameTrackInput, IDir, IMenu, ISongInfo } from 'src/types/globals'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'

const normalizePathKey = (value: string) =>
  normalizeFilePathForComparison(value, isCurrentRendererWindowsPathPlatform())

type ScanSongListResult = {
  scanData?: ISongInfo[]
  songListUUID?: string
}

export type SongListTarget = {
  uuid: string
  path: string
  name: string
}

type BuildLibraryContextMenuOptions = {
  dirData: IDir | null
  libraryAreaSelected: string
  libraryName: string
  creatingSongListUUID: string
  multiple?: boolean
}

export type UsbPlaylistSource = { uuid: string; name: string; type: 'songList' | 'setList' }

export const resolveUsbPlaylistSource = ({
  dirData,
  libraryAreaSelected,
  libraryName,
  creatingSongListUUID,
  multiple
}: BuildLibraryContextMenuOptions): UsbPlaylistSource | null => {
  if (
    multiple ||
    libraryAreaSelected !== libraryName ||
    !dirData?.uuid ||
    dirData.uuid === creatingSongListUUID ||
    isNeteaseVirtualUuid(dirData.uuid) ||
    !dirData.dirName.trim()
  )
    return null
  const { type, uuid, dirName } = dirData
  if (
    (type === 'setList' && libraryName === 'SetLibrary') ||
    (type === 'songList' &&
      ['FilterLibrary', 'CuratedLibrary', 'RecordingLibrary'].includes(libraryName))
  )
    return { type, uuid, name: dirName.trim() }
  return null
}

const canShowMissingAnalysisMenu = (
  node: IDir,
  libraryName: string,
  creatingSongListUUID: string
) =>
  (libraryName === 'FilterLibrary' || libraryName === 'CuratedLibrary') &&
  node.dirName !== '' &&
  creatingSongListUUID !== node.uuid &&
  (node.type === 'library' || node.type === 'dir' || node.type === 'songList')

/**
 * 这些库的根目录在磁盘上是真实存在的文件夹，可以在文件资源浏览器中直接定位。
 * 混音库 / Set 库 / 外部歌单 / 先锋设备不作为「文件夹」定位目标，故不在此列。
 */
export const canRevealLibraryRootInExplorer = (libraryAreaSelected: string): boolean =>
  libraryAreaSelected === 'FilterLibrary' ||
  libraryAreaSelected === 'CuratedLibrary' ||
  libraryAreaSelected === 'RecordingLibrary' ||
  libraryAreaSelected === 'RecycleBin'

const availableLibraryActions = ({
  dirData,
  libraryAreaSelected,
  libraryName,
  creatingSongListUUID
}: BuildLibraryContextMenuOptions): IMenu[][] => {
  if (!dirData) return []
  if (libraryAreaSelected === 'RecycleBin') {
    return [
      [{ menuName: 'recycleBin.permanentlyDelete' }],
      [{ menuName: 'tracks.showInFileExplorer' }],
      [{ menuName: 'tracks.convertFormat' }, { menuName: 'tracks.convertNonMp3ToMp3' }]
    ]
  }
  if (dirData.type === 'dir') {
    if (libraryAreaSelected === 'MixtapeLibrary') {
      return [
        [{ menuName: 'library.createMixtape' }, { menuName: 'library.createFolder' }],
        [{ menuName: 'common.rename' }, { menuName: 'common.delete' }],
        [{ menuName: 'similarTracks.menu' }]
      ]
    }
    if (libraryAreaSelected === 'SetLibrary') {
      return [
        [
          { menuName: 'library.createSetPlaylist' },
          { menuName: 'library.pasteSet' },
          { menuName: 'library.createSetFolder' }
        ],
        [{ menuName: 'library.importSetPackage' }],
        [{ menuName: 'common.rename' }, { menuName: 'common.delete' }],
        [{ menuName: 'similarTracks.menu' }]
      ]
    }
    return [
      [{ menuName: 'library.createPlaylist' }, { menuName: 'library.createFolder' }],
      [{ menuName: 'common.rename' }, { menuName: 'common.delete' }],
      [{ menuName: 'tracks.showInFileExplorer' }],
      [{ menuName: 'playlist.batchRename' }],
      [{ menuName: 'similarTracks.menu' }],
      ...(canShowMissingAnalysisMenu(dirData, libraryName, creatingSongListUUID)
        ? [[{ menuName: 'tracks.analyzeMissingTracks' as const }]]
        : [])
    ]
  }
  if (dirData.type === 'mixtapeList') {
    return [
      [{ menuName: 'playlist.autoMix' }],
      [{ menuName: 'common.rename' }, { menuName: 'playlist.deletePlaylist' }],
      [{ menuName: 'similarTracks.menu' }]
    ]
  }
  if (dirData.type === 'setList') {
    return [
      [{ menuName: 'library.exportSetPackage' }, { menuName: 'tracks.exportTracks' }],
      [
        { menuName: 'common.rename' },
        { menuName: 'playlist.deletePlaylist' },
        { menuName: 'playlist.emptyPlaylist' }
      ],
      [{ menuName: 'playlist.showInLeftPane' }, { menuName: 'playlist.showInRightPane' }],
      [
        { menuName: 'rekordboxDesktop.menuCreatePlaylistFromPlaylist' },
        { menuName: 'library.writeToSeratoPlaylist' },
        { menuName: 'library.writeToTraktorPlaylist' },
        { menuName: 'library.writeToEngineDjPlaylist' },
        { menuName: 'rekordboxXmlExport.menuExportPlaylist' }
      ],
      [{ menuName: 'metadata.autoFillMenu' }, { menuName: 'playlist.batchRename' }],
      [{ menuName: 'tracks.analyzeMissingTracks' }, { menuName: 'tracks.reanalyzePlaylist' }],
      [{ menuName: 'playlist.fingerprintDeduplicate' }],
      [{ menuName: 'similarTracks.menu' }],
      [{ menuName: 'playlist.setPreflight' }, { menuName: 'playlist.calculateSetDuration' }],
      [{ menuName: 'library.addToMixtape' }],
      [{ menuName: 'tracks.convertFormat' }, { menuName: 'tracks.convertNonMp3ToMp3' }]
    ]
  }
  const isCoreLibrary = libraryName === 'FilterLibrary' || libraryName === 'CuratedLibrary'
  return [
    [
      { menuName: 'tracks.importTracks' },
      ...(dirData.type === 'songList' && libraryName === 'FilterLibrary'
        ? [{ menuName: 'playlist.recentImports' as const }]
        : []),
      { menuName: 'tracks.exportTracks' }
    ],
    [
      { menuName: 'rekordboxDesktop.menuCreatePlaylistFromPlaylist' },
      { menuName: 'library.writeToSeratoPlaylist' },
      { menuName: 'library.writeToTraktorPlaylist' },
      { menuName: 'library.writeToEngineDjPlaylist' },
      { menuName: 'rekordboxXmlExport.menuExportPlaylist' }
    ],
    [
      { menuName: 'common.rename' },
      { menuName: 'playlist.deletePlaylist' },
      { menuName: 'playlist.emptyPlaylist' }
    ],
    [{ menuName: 'playlist.showInLeftPane' }, { menuName: 'playlist.showInRightPane' }],
    [{ menuName: 'tracks.showInFileExplorer' }],
    [{ menuName: 'metadata.autoFillMenu' }, { menuName: 'playlist.batchRename' }],
    [{ menuName: 'playlist.fingerprintDeduplicate' }, { menuName: 'fingerprints.analyzeAndAdd' }],
    [{ menuName: 'similarTracks.menu' }],
    ...(dirData.type === 'songList'
      ? [[{ menuName: 'playlist.calculateSetDuration' as const }]]
      : []),
    ...(dirData.type === 'songList' ? [[{ menuName: 'library.addToMixtape' as const }]] : []),
    [{ menuName: 'tracks.convertFormat' }, { menuName: 'tracks.convertNonMp3ToMp3' }],
    ...(isCoreLibrary
      ? [
          [
            { menuName: 'tracks.analyzeMissingTracks' as const },
            { menuName: 'tracks.reanalyzePlaylist' as const }
          ]
        ]
      : [])
  ]
}

export const buildLibraryContextMenuArr = (options: BuildLibraryContextMenuOptions): IMenu[][] => {
  const actions = availableLibraryActions(options)
  if (resolveUsbPlaylistSource(options)) actions.push([{ menuName: 'usbImport.menu' }])
  return arrangeLibraryMenu(actions, 'playlist')
}

export const collectSongListUuids = (uuids: string[]): string[] => {
  const seen = new Set<string>()
  const result: string[] = []
  const traverse = (node: IDir) => {
    if (node.type === 'songList' && !seen.has(node.uuid)) {
      seen.add(node.uuid)
      result.push(node.uuid)
    }
    if (Array.isArray(node.children)) {
      node.children.forEach((child) => traverse(child))
    }
  }
  for (const uuid of uuids) {
    const node = libraryUtils.getLibraryTreeByUUID(uuid)
    if (node) traverse(node)
  }
  return result
}

export const collectSetListUuids = (uuids: string[]): string[] => {
  const seen = new Set<string>()
  const result: string[] = []
  const traverse = (node: IDir) => {
    if (node.type === 'setList' && !seen.has(node.uuid)) {
      seen.add(node.uuid)
      result.push(node.uuid)
    }
    if (Array.isArray(node.children)) {
      node.children.forEach((child) => traverse(child))
    }
  }
  for (const uuid of uuids) {
    const node = libraryUtils.getLibraryTreeByUUID(uuid)
    if (node) traverse(node)
  }
  return result
}

const collectMixtapeListUuids = (uuids: string[]): string[] => {
  const seen = new Set<string>()
  const result: string[] = []
  const traverse = (node: IDir) => {
    if (node.type === 'mixtapeList' && !seen.has(node.uuid)) {
      seen.add(node.uuid)
      result.push(node.uuid)
    }
    if (Array.isArray(node.children)) {
      node.children.forEach((child) => traverse(child))
    }
  }
  for (const uuid of uuids) {
    const node = libraryUtils.getLibraryTreeByUUID(uuid)
    if (node) traverse(node)
  }
  return result
}

export const scanSongListsForFiles = async (uuids: string[]): Promise<string[]> => {
  const files: string[] = []
  for (const uuid of uuids) {
    const dirPath = libraryUtils.findDirPathByUuid(uuid)
    const scan = (await window.electron.ipcRenderer.invoke(
      'scanSongList',
      dirPath,
      uuid
    )) as ScanSongListResult | null
    if (Array.isArray(scan?.scanData)) {
      files.push(...scan.scanData.map((s) => s.filePath).filter((item): item is string => !!item))
    }
  }
  return files
}

/**
 * 扫描普通歌单（songList）的完整 ISongInfo 列表（含 artist/title），按 filePath 去重。
 * 供「批量查找相似歌曲」使用：既要当种子，又要拿 artist/title 做「剔除已拥有」。
 */
export const scanSongListsForSongs = async (uuids: string[]): Promise<ISongInfo[]> => {
  const songs: ISongInfo[] = []
  const seen = new Set<string>()
  for (const uuid of uuids) {
    const dirPath = libraryUtils.findDirPathByUuid(uuid)
    const scan = (await window.electron.ipcRenderer.invoke(
      'scanSongList',
      dirPath,
      uuid
    )) as ScanSongListResult | null
    if (!Array.isArray(scan?.scanData)) continue
    for (const song of scan.scanData) {
      if (song?.fileMissing || !song?.filePath) continue
      const key = normalizePathKey(String(song.filePath))
      if (seen.has(key)) continue
      seen.add(key)
      songs.push(song)
    }
  }
  return songs
}

export const loadSetPlaylistSongs = async (
  playlistUuid: string,
  options?: { requireComplete: true }
): Promise<ISongInfo[]> => {
  const result: ScanSongListResult | null = options
    ? await window.electron.ipcRenderer.invoke('setList:load-items', playlistUuid, options)
    : await window.electron.ipcRenderer.invoke('setList:load-items', playlistUuid)
  if (options && (!Array.isArray(result?.scanData) || result.songListUUID !== playlistUuid)) {
    throw new Error(t('tracks.analysisSourceUnavailable'))
  }
  return Array.isArray(result?.scanData) ? result.scanData : []
}

export const loadMixtapePlaylistSongs = async (
  playlistUuid: string,
  readOnly = false
): Promise<ISongInfo[]> => {
  const result = (await window.electron.ipcRenderer.invoke('mixtape:list', {
    playlistId: playlistUuid,
    readOnly
  })) as {
    items?: Array<Record<string, unknown>>
  } | null
  const rawItems = Array.isArray(result?.items) ? result.items : []
  return rawItems.map((item, index) =>
    mapMixtapeSnapshotToSongInfo(item, index, {
      buildDisplayPathByUuid: (uuid) => libraryUtils.buildDisplayPathByUuid(uuid)
    })
  )
}

export const collectOrderedSongsForMixtape = async (
  uuids: string[]
): Promise<MixtapeAppendSourceEntry[]> => {
  const targets: Array<{ uuid: string; type: 'songList' | 'setList' }> = []
  const seen = new Set<string>()
  const traverse = (node: IDir) => {
    if ((node.type === 'songList' || node.type === 'setList') && !seen.has(node.uuid)) {
      seen.add(node.uuid)
      targets.push({ uuid: node.uuid, type: node.type })
      return
    }
    if (Array.isArray(node.children)) {
      node.children.forEach((child) => traverse(child))
    }
  }
  for (const uuid of uuids) {
    const node = libraryUtils.getLibraryTreeByUUID(uuid)
    if (node) traverse(node)
  }

  const entries: MixtapeAppendSourceEntry[] = []
  for (const target of targets) {
    const originPathSnapshot = libraryUtils.buildDisplayPathByUuid(target.uuid)
    let songs: ISongInfo[] = []
    if (target.type === 'setList') {
      songs = await loadSetPlaylistSongs(target.uuid)
    } else {
      const dirPath = libraryUtils.findDirPathByUuid(target.uuid)
      const scan = (await window.electron.ipcRenderer.invoke(
        'scanSongList',
        dirPath,
        target.uuid
      )) as ScanSongListResult | null
      songs = Array.isArray(scan?.scanData) ? scan.scanData : []
    }
    entries.push(
      ...songs.map((song) => ({
        song,
        originPlaylistUuid: target.uuid,
        originPathSnapshot
      }))
    )
  }
  return entries
}

const collectSetPlaylistFiles = async (uuids: string[]): Promise<string[]> => {
  const files: string[] = []
  for (const uuid of uuids) {
    const songs = await loadSetPlaylistSongs(uuid)
    files.push(
      ...songs
        .filter((song) => !song.fileMissing)
        .map((song) => song.filePath)
        .filter((item): item is string => !!item)
    )
  }
  return files
}

export const uniqueFilePaths = (files: string[]) => {
  const byKey = new Map<string, string>()
  for (const filePath of files) {
    const value = String(filePath || '').trim()
    const key = normalizePathKey(value)
    if (!value || byKey.has(key)) continue
    byKey.set(key, value)
  }
  return [...byKey.values()]
}

export const collectSetPlaylistMissingAnalysisFiles = async (
  uuids: string[],
  requiresRuntimeAnalysis: boolean,
  options: { onPlaylistScanned?: () => void } = {}
): Promise<string[]> => {
  const files: string[] = []
  const seen = new Set<string>()
  for (const uuid of uuids) {
    try {
      const songs = await loadSetPlaylistSongs(uuid, { requireComplete: true })
      files.push(
        ...collectMissingAnalysisFilesFromSongs(songs, requiresRuntimeAnalysis, seen, {
          includeSongStructure: true
        })
      )
    } finally {
      options.onPlaylistScanned?.()
    }
  }
  return files
}

export const collectSetPlaylistTracksForBatchRename = async (
  uuids: string[]
): Promise<IBatchRenameTrackInput[]> => {
  const tracks: IBatchRenameTrackInput[] = []
  let order = 0
  for (const uuid of uuids) {
    const songs = await loadSetPlaylistSongs(uuid)
    for (const song of songs) {
      if (song.fileMissing || !song.filePath) continue
      tracks.push({
        order,
        songListUUID: uuid,
        filePath: song.filePath,
        fileName: song.fileName || '',
        title: song.title,
        artist: song.artist,
        album: song.album,
        genre: song.genre,
        label: song.label,
        duration: song.duration,
        key: song.key,
        bpm: song.bpm
      })
      order += 1
    }
  }
  return tracks
}

export const collectFilesForCurrentTrackOperation = async (operateUuids: string[]) => {
  const songListUuids = collectSongListUuids(operateUuids)
  const setListUuids = collectSetListUuids(operateUuids)
  const songLists = songListUuids.map((uuid) => ({
    songListPath: libraryUtils.findDirPathByUuid(uuid),
    songListUUID: uuid
  }))
  const [songListFiles, setPlaylistFiles] = await Promise.all([
    songLists.length ? collectFilesForAudioConvert(songLists) : Promise.resolve([]),
    setListUuids.length ? collectSetPlaylistFiles(setListUuids) : Promise.resolve([])
  ])
  return songListFiles === null ? null : [...songListFiles, ...setPlaylistFiles]
}

export const collectSongListTargets = (root: IDir): SongListTarget[] => {
  const result: SongListTarget[] = []
  const traverse = (node: IDir) => {
    if (node.type === 'songList') {
      result.push({
        uuid: node.uuid,
        path: libraryUtils.findDirPathByUuid(node.uuid),
        name: node.dirName
      })
    }
    if (Array.isArray(node.children)) {
      node.children.forEach((child) => traverse(child))
    }
  }
  traverse(root)
  return result
}

/**
 * 为「批量查找相似歌曲」收集完整 ISongInfo 列表：
 * 普通歌单走 scanSongListsForSongs，Set 歌单走 loadSetPlaylistSongs，
 * 混音歌单走 mixtape:list，按 filePath 去重合并。
 * 传入原始 operate UUIDs（库/文件夹/歌单皆可），内部递归展开到歌单。
 */
export const collectSongsForSimilarBatch = async (operateUuids: string[]): Promise<ISongInfo[]> => {
  const songListUuids = collectSongListUuids(operateUuids)
  const setListUuids = collectSetListUuids(operateUuids)
  const mixtapeListUuids = collectMixtapeListUuids(operateUuids)
  const [songListSongs, setSongsArrays, mixtapeSongsArrays] = await Promise.all([
    songListUuids.length ? scanSongListsForSongs(songListUuids) : Promise.resolve([]),
    setListUuids.length
      ? Promise.all(setListUuids.map((uuid) => loadSetPlaylistSongs(uuid)))
      : Promise.resolve([] as ISongInfo[][]),
    mixtapeListUuids.length
      ? Promise.all(mixtapeListUuids.map((uuid) => loadMixtapePlaylistSongs(uuid)))
      : Promise.resolve([] as ISongInfo[][])
  ])
  const merged: ISongInfo[] = [...songListSongs]
  const seen = new Set(songListSongs.map((s) => normalizePathKey(String(s.filePath))))
  for (const arr of [...setSongsArrays, ...mixtapeSongsArrays]) {
    for (const song of arr) {
      if (song?.fileMissing || !song?.filePath) continue
      const key = normalizePathKey(String(song.filePath))
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(song)
    }
  }
  return merged
}

export const buildPlaylistDeleteConfirmOptions = (
  targetNodes: IDir[],
  libraryName?: string
): {
  title: string
  confirmText: string
  content: string[]
  destructive: true
  confirmOnEnter: false
} => {
  const singleNode = targetNodes.length === 1 ? targetNodes[0] : null
  const isSetTarget = targetNodes.some(
    (node) => node.type === 'setList' || libraryName === 'SetLibrary'
  )
  const confirmMessage = singleNode
    ? t(
        singleNode.type === 'dir'
          ? 'playlist.deleteFolderConfirmSingle'
          : 'playlist.deletePlaylistConfirmSingle',
        { name: singleNode.dirName }
      )
    : t('playlist.deleteItemsConfirmMultiple', { count: targetNodes.length })
  return {
    title: t(singleNode?.type === 'dir' ? 'common.delete' : 'playlist.deletePlaylist'),
    confirmText: t(singleNode?.type === 'dir' ? 'common.delete' : 'playlist.deletePlaylist'),
    content: [
      confirmMessage,
      t(isSetTarget ? 'playlist.deleteSetIrreversibleHint' : 'playlist.deleteMoveToRecycleBinHint')
    ],
    destructive: true,
    confirmOnEnter: false
  }
}

export const buildPlaylistEmptyConfirmOptions = (
  uuids: string[],
  isSet: boolean
): {
  title: string
  confirmText: string
  content: string[]
  destructive: true
  confirmOnEnter: false
} => {
  const singleNode = uuids.length === 1 ? libraryUtils.getLibraryTreeByUUID(uuids[0]) : null
  return {
    title: t('playlist.emptyPlaylist'),
    confirmText: t('playlist.emptyPlaylist'),
    content: [
      singleNode
        ? t('playlist.emptyPlaylistConfirmSingle', { name: singleNode.dirName })
        : t('playlist.emptyPlaylistConfirmMultiple', { count: uuids.length }),
      t(isSet ? 'playlist.deleteSetIrreversibleHint' : 'playlist.deleteMoveToRecycleBinHint')
    ],
    destructive: true,
    confirmOnEnter: false
  }
}
