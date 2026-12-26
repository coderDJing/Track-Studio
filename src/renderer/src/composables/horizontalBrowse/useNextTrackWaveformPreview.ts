import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import { useWaveformPreview } from '@renderer/pages/modules/songsArea/SongListRows/useWaveformPreview'
import {
  useRuntimeStore,
  type ISongsAreaPaneRuntimeState,
  type SongsAreaPaneKey
} from '@renderer/stores/runtime'
import { isSavedSongFilterUuid, useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import type { NextTrackScope } from '@shared/uiSettings'
import { nextTrackSongId, type NextTrackMatch } from './horizontalBrowseNextTrackRanking'
import { validateCuratedTrack } from './nextTrackCurated'

export type NextTrackWaveformSessionMeta = {
  sourceLibraryName: string
  songListRootDir: string
  externalWaveformRootPath: string | undefined
  isDjPlaylist: boolean
}

const normalizeLibraryPath = (value: string) => (value || '').replace(/\\/g, '/')

const resolveCoreLibraryNameBySongListUUID = (uuid: string) => {
  const dirPath = normalizeLibraryPath(libraryUtils.findDirPathByUuid(uuid))
  if (dirPath === 'library/FilterLibrary' || dirPath.startsWith('library/FilterLibrary/')) {
    return 'FilterLibrary'
  }
  if (dirPath === 'library/CuratedLibrary' || dirPath.startsWith('library/CuratedLibrary/')) {
    return 'CuratedLibrary'
  }
  if (dirPath === 'library/SetLibrary' || dirPath.startsWith('library/SetLibrary/')) {
    return 'SetLibrary'
  }
  if (dirPath === 'library/MixtapeLibrary' || dirPath.startsWith('library/MixtapeLibrary/')) {
    return 'MixtapeLibrary'
  }
  return ''
}

export const resolveNextTrackWaveformSessionMeta = (
  runtime: ReturnType<typeof useRuntimeStore>,
  source: ISongsAreaPaneRuntimeState
): NextTrackWaveformSessionMeta => {
  const uuid = source.songListUUID
  if (source.djPlaylist) {
    return {
      sourceLibraryName: 'PioneerDeviceLibrary',
      songListRootDir: 'library/PioneerDeviceLibrary',
      externalWaveformRootPath: source.djPlaylist.browser.selectedSourceRootPath || undefined,
      isDjPlaylist: true
    }
  }

  let sourceLibraryName: string
  if (isQqPlaylistUuid(uuid)) {
    sourceLibraryName = 'QqMusicLibrary'
  } else if (isSavedSongFilterUuid(uuid)) {
    const savedFilters = useSavedSongFiltersStore()
    sourceLibraryName =
      savedFilters.get(runtime.libraryTree.uuid, uuid)?.sourceLibrary || runtime.libraryAreaSelected
  } else if (uuid === RECORDING_LIBRARY_UUID) {
    sourceLibraryName = 'RecordingLibrary'
  } else {
    sourceLibraryName =
      resolveCoreLibraryNameBySongListUUID(uuid) || runtime.libraryAreaSelected || ''
  }

  const isMixtapeList = libraryUtils.getLibraryTreeByUUID(uuid)?.type === 'mixtapeList'
  const songListRootDir =
    uuid === RECORDING_LIBRARY_UUID
      ? 'library/RecordingLibrary'
      : isMixtapeList
        ? ''
        : libraryUtils.findDirPathByUuid(uuid) || ''

  return {
    sourceLibraryName,
    songListRootDir,
    externalWaveformRootPath: undefined,
    isDjPlaylist: false
  }
}

export function useNextTrackWaveformPreview(params: {
  isOpen: Readonly<Ref<boolean>>
  session: Readonly<
    Ref<
      | ({
          pane: SongsAreaPaneKey
          sourceList: string
          scope: NextTrackScope
        } & NextTrackWaveformSessionMeta)
      | null
    >
  >
  visibleEntries: Readonly<Ref<readonly { match: NextTrackMatch; index: number }[]>>
  actualVisibleStartIndex: Readonly<Ref<number>>
  actualVisibleEndIndex: Readonly<Ref<number>>
  renderWidth: Readonly<Ref<number>>
  onPruneMissingMatch: (matchId: string) => void
  onAudition?: () => void
  onCheckFailed?: () => void
}) {
  const ownedPreviewFilePath = ref('')
  const curatedPreviewSourceUuid = ref('')
  let previewRequestToken = 0

  const visibleSongsWithIndex = computed(() =>
    params.isOpen.value
      ? params.visibleEntries.value.map(({ match, index }) => ({
          song: match.song,
          idx: index
        }))
      : []
  )

  const visibleColumns = computed<ISongsAreaColumn[]>(() =>
    params.isOpen.value
      ? [
          {
            key: 'waveformPreview',
            columnName: 'waveformPreview',
            show: true,
            width: Math.max(1, Math.round(params.renderWidth.value || 680))
          }
        ]
      : []
  )

  const sourceLibraryName = computed(() => params.session.value?.sourceLibraryName ?? '')
  // 精选库候选可能来自不同歌单，试听和播放指针必须共用实际来源。
  const sourceSongListUUID = computed(() =>
    params.session.value?.scope === 'curated'
      ? curatedPreviewSourceUuid.value
      : (params.session.value?.sourceList ?? '')
  )
  const sourcePaneKey = computed<SongsAreaPaneKey | ''>(() => params.session.value?.pane ?? '')
  const songListRootDir = computed(() => params.session.value?.songListRootDir)
  const externalWaveformRootPath = computed(() => params.session.value?.externalWaveformRootPath)

  const waveform = useWaveformPreview({
    visibleSongsWithIndex,
    visibleColumns,
    sourceLibraryName,
    sourceSongListUUID,
    sourcePaneKey,
    songListRootDir,
    externalWaveformRootPath,
    actualVisibleStartIndex: params.actualVisibleStartIndex,
    actualVisibleEndIndex: params.actualVisibleEndIndex,
    getAnalysisProgress: () => null
  })

  const audition = async (song: ISongInfo, play: () => void) => {
    const token = ++previewRequestToken
    const startSession = params.session.value
    const filePath = typeof song?.filePath === 'string' ? song.filePath.trim() : ''
    if (!startSession || !params.isOpen.value || !filePath || song.fileMissing) return
    params.onAudition?.()
    const curated = startSession.scope === 'curated'
    if (curated || startSession.isDjPlaylist) {
      const current = () =>
        token === previewRequestToken &&
        params.isOpen.value &&
        params.session.value === startSession
      let exists: boolean
      try {
        exists = curated
          ? await validateCuratedTrack(song)
          : Boolean(await window.electron.ipcRenderer.invoke('check-path-exists', filePath))
      } catch {
        if (current()) params.onCheckFailed?.()
        return
      }
      if (!current()) return
      if (!exists) {
        if (!curated) song.fileMissing = true
        params.onPruneMissingMatch(nextTrackSongId(song))
        return
      }
    }
    if (curated) curatedPreviewSourceUuid.value = song.savedFilterSourceUuid ?? ''
    ownedPreviewFilePath.value = song.filePath
    play()
  }

  const handleWaveformClick = (song: ISongInfo, event: MouseEvent) => {
    if (event.button !== 0) return
    const percent = waveform.getWaveformClickPercent(song.filePath, event.clientX)
    return audition(song, () => waveform.requestWaveformPreview(song, percent))
  }

  const handleWaveformHotCueClick = (song: ISongInfo, sec: number) =>
    audition(song, () => waveform.requestWaveformPreviewAtSeconds(song, sec))

  const handleWaveformStopClick = (event: MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    previewRequestToken += 1
    ownedPreviewFilePath.value = ''
    waveform.stopWaveformPreview()
  }

  const releaseOwnedPreviewForSwitch = () => {
    previewRequestToken += 1
    ownedPreviewFilePath.value = ''
  }

  const stopOwnedPreview = () => {
    previewRequestToken += 1
    if (!ownedPreviewFilePath.value) return
    ownedPreviewFilePath.value = ''
    waveform.stopWaveformPreview()
  }

  const handleWaveformPreviewState = (payload?: { active?: boolean; filePath?: string | null }) => {
    if (!ownedPreviewFilePath.value) return
    if (!payload?.active) {
      if (
        !payload?.filePath ||
        sameRendererFilePath(ownedPreviewFilePath.value, payload.filePath)
      ) {
        ownedPreviewFilePath.value = ''
      }
      return
    }
    if (payload.filePath && !sameRendererFilePath(ownedPreviewFilePath.value, payload.filePath)) {
      ownedPreviewFilePath.value = ''
    }
  }

  watch(params.isOpen, (open) => {
    if (!open) stopOwnedPreview()
  })

  watch(params.session, () => {
    previewRequestToken += 1
  })

  emitter.on('waveform-preview:state', handleWaveformPreviewState)
  onBeforeUnmount(() => {
    emitter.off('waveform-preview:state', handleWaveformPreviewState)
    stopOwnedPreview()
  })

  return {
    ...waveform,
    handleWaveformClick,
    handleWaveformHotCueClick,
    handleWaveformStopClick,
    releaseOwnedPreviewForSwitch,
    stopOwnedPreview
  }
}
