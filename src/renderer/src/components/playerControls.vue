<script setup lang="ts">
import { usePlayerMediaSession } from './usePlayerMediaSession'
import { localPlayerActionsAllowed } from '@renderer/utils/activeSongListContext'
import { usePlayerTransportButtons } from './usePlayerTransportButtons'
import { resolveQuickCuratedMove } from '@renderer/pages/modules/songPlayer/quickCuratedMove'
import { sectionJumpShortcuts } from '@renderer/pages/modules/songPlayer/sectionJumpShortcuts'
import { useAnchoredMenuPopover } from '@renderer/composables/useAnchoredMenuPopover'

import previousSongAsset from '@renderer/assets/previousSong.svg?asset'
import fastBackwardAsset from '@renderer/assets/fastBackward.svg?asset'
import playAsset from '@renderer/assets/play.svg?asset'
import pauseAsset from '@renderer/assets/pause.svg?asset'
import fastForwardAsset from '@renderer/assets/fastForward.svg?asset'
import nextSongAsset from '@renderer/assets/nextSong.svg?asset'
import moreAsset from '@renderer/assets/more.svg?asset'
import { ref, onUnmounted, watch, useTemplateRef, onMounted, computed } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { useRuntimeStore } from '@renderer/stores/runtime'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import { analyzeFingerprintsForPaths } from '@renderer/utils/fingerprintActions'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { isEditablePioneerUsbSong } from '@renderer/utils/pioneerUsbEditing'
import { isNeteaseStreamSong, parseNeteaseSongId } from '@renderer/utils/neteaseSongs'
import {
  mapExistingNeteaseSongsToLocalFiles,
  mapNeteaseSongsToLocalFiles
} from '@renderer/utils/neteaseLocalFiles'
import {
  exportStreamingTracksToRekordboxXml,
  showNeteaseSongInFolder,
  startNeteaseAudioConvert,
  startNeteaseBpmFix
} from '@renderer/utils/neteaseLocalActions'
import { startBpmFix } from '@renderer/utils/bpmFixActions'
import type { LibraryTransferActionMode } from '@renderer/utils/libraryTransfer'
import PlayerMusicSearchMenu from './PlayerMusicSearchMenu.vue'
import { invokeMetadataAutoFill } from '@renderer/utils/metadataAutoFill'
import { explainAcoustIdLookupBlock } from '@renderer/utils/acoustid'
import { openRekordboxDesktopPlaylistForSelectedTracks } from '@renderer/utils/rekordboxDesktopPlaylist'
import { openExternalLibraryPlaylistForSelectedTracks } from '@renderer/utils/externalLibraryPlaylist'
import { openRekordboxXmlExportForSelectedTracks } from '@renderer/utils/rekordboxXmlExport'
import { startAudioConvertFromFiles } from '@renderer/utils/audioConvertActions'
import {
  isReadOnlyRekordboxDesktopSource,
  startTrackReanalysisWithDjSources
} from '@renderer/utils/djFrkbAnalysis'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { useStreamingPlayerMenu } from './useStreamingPlayerMenu'
import {
  findPlayingSongIndexInList,
  resolvePlaybackDeleteAllAboveTarget
} from '@shared/playbackDeleteAllAbove'
import { resolvePlaybackDeleteAllAboveLibraryType } from '@renderer/pages/modules/songPlayer/usePlayerDeleteAllAbove'
import {
  resolvePlaybackEffectiveSourceUuid,
  resolvePlaybackSourceLibraryName as resolvePlaybackSourceLibraryNameForSong,
  syncRemovedPlaybackSourceItemIds,
  syncRemovedPlaybackSourcePaths
} from '@renderer/pages/modules/songPlayer/playbackSavedFilterSource'
import { isWindowsPathPlatform } from '@shared/filePathComparison'
import {
  type ISongInfo,
  type IMetadataAutoFillSummary,
  type IMetadataAutoFillItemResult
} from '../../../types/globals'
import { canRemoveTracksFromNeteasePlaylist } from '@renderer/utils/neteasePlaylistContext'
const previousSong = previousSongAsset
const fastBackward = fastBackwardAsset
const play = playAsset
const pause = pauseAsset
const fastForward = fastForwardAsset
const nextSong = nextSongAsset
const uuid = uuidV4()
const runtime = useRuntimeStore()
const audition = computed(() => runtime.playingData.playingSongListUUID === EXTERNAL_PLAYLIST_UUID)
const props = withDefaults(
  defineProps<{
    variant?: 'main' | 'mini'
    hidePlaybackControls?: boolean
    showSectionShortcuts?: boolean
    playing?: boolean
    miniMoreMenuOpen?: boolean
    hasPrev?: boolean
    hasNext?: boolean
  }>(),
  {
    variant: 'main',
    hidePlaybackControls: false,
    playing: false,
    miniMoreMenuOpen: false,
    hasPrev: undefined,
    hasNext: undefined
  }
)
const isReadOnlyPlaybackSource = computed(() =>
  isExternalDjPlaybackSource(
    runtime.playingData.playingSongListUUID,
    runtime.playingData.playingSong
  )
)
const isReadOnlyDesktopAnalysisSource = computed(() =>
  isReadOnlyRekordboxDesktopSource(
    runtime.playingData.playingSong,
    runtime.playingData.playingSongListUUID
  )
)
const moreMenuShow = ref(false)
const streamingMenu = useStreamingPlayerMenu(moreMenuShow, () => closeMoreMenu())
const isStreamOnlySong = computed(
  () => !!streamingMenu.origin.value || isNeteaseStreamSong(runtime.playingData.playingSong)
)
const streamOnlyDownloaded = computed(() => {
  if (!streamingMenu.origin.value)
    return runtime.playingData.playingSong?.neteaseDownloaded === true
  const path = streamingMenu.localPath.value
  return path === undefined ? undefined : Boolean(path)
})
const streamOnlyCanRemoveFromPlaylist = computed(() =>
  streamingMenu.origin.value
    ? streamingMenu.editable.value
    : canRemoveTracksFromNeteasePlaylist(
        runtime.libraryTree,
        runtime.playingData.playingSongListUUID
      )
)
const neteaseSongIdOf = (song: ISongInfo) =>
  String(song.neteaseSongId || parseNeteaseSongId(song.filePath) || '')
const markPlayingSongDownloaded = (expected: ISongInfo) => {
  const current = runtime.playingData.playingSong
  const id = neteaseSongIdOf(expected)
  if (current && id && neteaseSongIdOf(current) === id) current.neteaseDownloaded = true
}
const resolvePlayingSongForLocalAction = async (): Promise<ISongInfo | null> => {
  const song = runtime.playingData.playingSong
  if (!song) return null
  if (!isNeteaseStreamSong(song)) return { ...song }
  const mapped = await mapNeteaseSongsToLocalFiles([song])
  const resolved = mapped[0]
  if (!resolved) return null
  markPlayingSongDownloaded(song)
  return resolved
}
const isPlaying = computed(() => props.playing === true)
watch(
  () => runtime.activeMenuUUID,
  (val) => {
    if (val !== uuid) {
      moreMenuShow.value = false
    }
  }
)
const emits = defineEmits([
  'pause',
  'play',
  'fastForward',
  'fastBackward',
  'nextSong',
  'previousSong',
  'delSong',
  'delAllAbove',
  'moveToLikeLibrary',
  'moveToListLibrary',
  'moveToSetLibrary',
  'moveToMixtapeLibrary',
  'exportTrack',
  'toggleMiniWindow',
  'toggleMiniMoreMenu'
])

const {
  fastBackwardLabel,
  fastForwardLabel,
  handlePause,
  handlePlay,
  handleFastForward,
  handleFastBackward,
  stopTransportRepeat,
  handleNextSong,
  handlePreviousSong
} = usePlayerTransportButtons(emits)

const handelMoreClick = () => {
  if (moreMenuShow.value) {
    runtime.activeMenuUUID = ''
    moreMenuShow.value = false
    return
  }
  runtime.activeMenuUUID = uuid
  moreMenuShow.value = true
}

const previousSongRef = useTemplateRef('previousSongRef')
const fastBackwardRef = useTemplateRef('fastBackwardRef')
const playPauseRef = useTemplateRef('playPauseRef')
const fastForwardRef = useTemplateRef('fastForwardRef')
const previousSectionShortcut = computed(() =>
  props.showSectionShortcuts
    ? { title: t('player.previousSection'), shortcut: sectionJumpShortcuts.previous }
    : undefined
)
const nextSectionShortcut = computed(() =>
  props.showSectionShortcuts
    ? { title: t('player.nextSection'), shortcut: sectionJumpShortcuts.next }
    : undefined
)
const nextSongRef = useTemplateRef('nextSongRef')
const moreButtonRef = useTemplateRef<HTMLButtonElement>('moreButtonRef')
const moreMenuRef = useTemplateRef<HTMLDivElement>('moreMenuRef')
const moveToCuratedRef = useTemplateRef<HTMLButtonElement>('moveToCuratedRef')
const quickMoveShortcut = computed(() => {
  if (props.variant !== 'main' || !moreMenuShow.value) return
  const move = resolveQuickCuratedMove(runtime)
  if (!move) return
  return {
    title: move.target
      ? t('player.quickMoveToNamedPlaylist', { name: move.target.name })
      : t('player.quickMoveChooseFirst'),
    shortcut: 'Shift+E'
  }
})
const miniWindowRef = useTemplateRef<HTMLButtonElement>('miniWindowRef')

const handleTransportButtonKeydown = (
  action: 'fastBackward' | 'fastForward',
  event: KeyboardEvent
) => {
  if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey)
    return
  event.preventDefault()
  if (event.repeat) return
  if (action === 'fastBackward') handleFastBackward()
  else handleFastForward()
}

const { popoverStyle: moreMenuPopoverStyle, handleMenuKeydown: handleMoreMenuKeydown } =
  useAnchoredMenuPopover({
    open: moreMenuShow,
    anchor: moreButtonRef,
    panel: moreMenuRef,
    scopeId: uuid,
    width: 280,
    maxHeight: () => Math.max(180, window.innerHeight - 56),
    outsideIgnoreSelector: '.player-music-search-submenu',
    onClose: () => {
      if (runtime.activeMenuUUID === uuid) runtime.activeMenuUUID = ''
      moreMenuShow.value = false
    }
  })

const handleMoreButtonClick = () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  if (props.variant === 'mini') {
    const button = moreButtonRef.value
    button?.focus({ preventScroll: true })
    const rect = button?.getBoundingClientRect()
    emits(
      'toggleMiniMoreMenu',
      rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null
    )
    return
  }
  handelMoreClick()
}

const delSong = () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  closeMoreMenu()
  emits('delSong')
}

const moveToLikeLibrary = (actionMode: LibraryTransferActionMode = 'move') => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  closeMoreMenu()
  emits('moveToLikeLibrary', runtime.playingData.playingSong, actionMode)
}

const moveToListLibrary = (actionMode: LibraryTransferActionMode = 'move') => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  closeMoreMenu()
  emits('moveToListLibrary', runtime.playingData.playingSong, actionMode)
}
const copyToLikeLibrary = () => {
  moveToLikeLibrary('copy')
}
const copyToListLibrary = () => {
  moveToListLibrary('copy')
}
const moveToSetLibrary = () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  closeMoreMenu()
  emits('moveToSetLibrary', runtime.playingData.playingSong)
}
const moveToMixtapeLibrary = () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  closeMoreMenu()
  emits('moveToMixtapeLibrary', runtime.playingData.playingSong)
}
const exportTrack = () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  closeMoreMenu()
  emits('exportTrack')
}
const showInFileExplorer = () => {
  const song = runtime.playingData.playingSong
  if (!song) return
  closeMoreMenu()
  if (isNeteaseStreamSong(song)) {
    void showNeteaseSongInFolder(song)
    return
  }
  window.electron.ipcRenderer.send('show-item-in-folder', song.filePath)
}

const closeMoreMenu = () => {
  runtime.activeMenuUUID = ''
  moreMenuShow.value = false
}

const delAllAbove = () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  closeMoreMenu()
  emits('delAllAbove')
}

const resolvePlaybackSourceSongListPath = (
  listUuid = runtime.playingData.playingSongListUUID,
  song = runtime.playingData.playingSong
) => {
  const effectiveUuid = resolvePlaybackEffectiveSourceUuid(listUuid, song)
  return effectiveUuid ? String(libraryUtils.findDirPathByUuid(effectiveUuid) || '') : ''
}

const handleAnalyzeCurrentSongFingerprint = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const filePath = runtime.playingData.playingSong?.filePath
  if (!filePath) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('fingerprints.noPlayingTrack')],
      confirmShow: false
    })
    return
  }
  closeMoreMenu()
  await analyzeFingerprintsForPaths([filePath], { origin: 'player' })
}

const handleSimilarTracks = async () => {
  const song = runtime.playingData.playingSong
  if (!song) return
  closeMoreMenu()
  const { default: openBatchSimilarTracksDialog } =
    await import('@renderer/components/batchSimilarTracksDialog')
  await openBatchSimilarTracksDialog([song])
}

const handleAutoFillMetadata = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const filePath = runtime.playingData.playingSong?.filePath
  if (!filePath) return
  if (await blockIfProgressing()) return
  closeMoreMenu()
  const lookupBlock = await explainAcoustIdLookupBlock()
  if (lookupBlock) {
    await confirm({
      title: t('metadata.autoFillFingerprintHintTitle'),
      content: lookupBlock,
      confirmShow: false
    })
  }
  if (await blockIfProgressing()) return
  runtime.isProgressing = true
  let summary: IMetadataAutoFillSummary | null = null
  let hadError = false
  try {
    summary = await invokeMetadataAutoFill([filePath])
  } catch (error: unknown) {
    hadError = true
    await confirm({
      title: t('common.error'),
      content: [error instanceof Error ? error.message : String(error || t('common.unknownError'))],
      confirmShow: false
    })
  } finally {
    runtime.isProgressing = false
  }
  if (!summary) {
    if (!hadError) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('metadata.autoFillNoEligible')],
        confirmShow: false
      })
    }
    return
  }
  const { default: openAutoSummary } =
    await import('@renderer/components/autoMetadataSummaryDialog')
  await openAutoSummary(summary)
  applyMetadataChangesToPlayingSong(summary.items)
}

const emitMetadataUpdates = (updates: Array<{ song: ISongInfo; oldFilePath?: string }>) => {
  if (!updates.length) return
  try {
    emitter.emit('metadataBatchUpdated', { updates })
  } catch {}
}

const applyMetadataChangesToPlayingSong = (items?: IMetadataAutoFillItemResult[]) => {
  if (!items?.length) return
  const updates: Array<{ song: ISongInfo; oldFilePath?: string }> = []
  for (const item of items) {
    if (item.status === 'applied' && item.updatedSongInfo) {
      updates.push({
        song: item.updatedSongInfo,
        oldFilePath: item.oldFilePath
      })
    }
  }
  emitMetadataUpdates(updates)
}

const handleEditMetadata = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const filePath = runtime.playingData.playingSong?.filePath
  if (!filePath) return
  closeMoreMenu()
  const { default: openEditMetadataDialog } =
    await import('@renderer/components/editMetadataDialog')
  const result = await openEditMetadataDialog({ filePath })
  if (result && result !== 'cancel') {
    emitMetadataUpdates([
      {
        song: result.updatedSongInfo,
        oldFilePath: result.oldFilePath
      }
    ])
  }
}

const handleConvertFormat = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const song = runtime.playingData.playingSong
  if (!song) return
  closeMoreMenu()
  if (isNeteaseStreamSong(song)) {
    await startNeteaseAudioConvert([song], runtime.setting.audioExt)
    return
  }
  const filePath = song.filePath
  if (!filePath) return
  try {
    const effectiveSourceUuid = resolvePlaybackEffectiveSourceUuid(
      runtime.playingData.playingSongListUUID,
      song
    )
    await startAudioConvertFromFiles({
      files: [filePath],
      allowedSourceExts: runtime.setting.audioExt,
      songListUUID: effectiveSourceUuid
    })
  } catch {
    // 忽略错误，由主进程统一上报
  }
}

const handleBpmFix = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const song = runtime.playingData.playingSong
  if (!song) return
  closeMoreMenu()
  if (isNeteaseStreamSong(song)) {
    await startNeteaseBpmFix([song])
    return
  }
  const filePath = String(song.filePath || '').trim()
  if (!filePath) return
  const songListUUID = resolvePlaybackEffectiveSourceUuid(
    runtime.playingData.playingSongListUUID,
    song
  )
  await startBpmFix({
    filePaths: [filePath],
    songListUUID,
    songListPath: libraryUtils.findDirPathByUuid(songListUUID) || ''
  })
}

const handleStemSeparation = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const song = runtime.playingData.playingSong
  if (!song) return
  closeMoreMenu()
  const targetSong = isNeteaseStreamSong(song) ? await resolvePlayingSongForLocalAction() : song
  if (!targetSong?.filePath) return
  const { default: openLibraryStemSeparationDialog } =
    await import('@renderer/components/libraryStemSeparationDialog')
  await openLibraryStemSeparationDialog({
    filePath: targetSong.filePath,
    songTitle: targetSong.title
  })
}

const handleClearTrackCache = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const song = runtime.playingData.playingSong
  if (!song) return
  closeMoreMenu()
  const targetSong = isNeteaseStreamSong(song)
    ? (await mapExistingNeteaseSongsToLocalFiles([song]))[0] || null
    : song
  const filePath = String(targetSong?.filePath || '').trim()
  if (!filePath || !targetSong) return
  await startTrackReanalysisWithDjSources([targetSong])
}

const blockIfProgressing = async (): Promise<boolean> => {
  if (!runtime.isProgressing) return false
  await confirm({
    title: t('dialog.hint'),
    content: [t('import.waitForTask')],
    confirmShow: false
  })
  return true
}

const handleDesktopPlaylist = async (kind: 'rekordbox' | 'serato' | 'traktor' | 'engineDj') => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const song = runtime.playingData.playingSong
  if (!song) return
  const sourceListUuid = runtime.playingData.playingSongListUUID
  if (await blockIfProgressing()) return
  closeMoreMenu()
  const tracks = isNeteaseStreamSong(song) ? await mapNeteaseSongsToLocalFiles([song]) : [song]
  if (!tracks.length) return
  if (isNeteaseStreamSong(song)) markPlayingSongDownloaded(song)
  if (await blockIfProgressing()) return
  runtime.isProgressing = true
  try {
    const effectiveSourceUuid = resolvePlaybackEffectiveSourceUuid(sourceListUuid, song)
    const songListPath = resolvePlaybackSourceSongListPath(sourceListUuid, song)
    const keepSourceTracks = isNeteaseStreamSong(song) || Boolean(song.neteaseSongId)
    const summary =
      kind === 'rekordbox'
        ? await openRekordboxDesktopPlaylistForSelectedTracks({
            tracks,
            songListUUID: effectiveSourceUuid,
            forceKeepSourceTracks: keepSourceTracks,
            ...(songListPath ? { deletePayload: { songListPath } } : {})
          })
        : await openExternalLibraryPlaylistForSelectedTracks({
            tracks,
            kind,
            localSource:
              songListPath &&
              resolvePlaybackSourceLibraryName(sourceListUuid, song) &&
              !keepSourceTracks
                ? { songListPath }
                : undefined
          })
    if (summary?.removedSetItemIds?.length) {
      syncRemovedPlaybackSourceItemIds(runtime, summary.removedSetItemIds, sourceListUuid, song)
    } else if (summary?.removedSourceFilePaths?.length) {
      syncRemovedPlaybackSourcePaths(runtime, summary.removedSourceFilePaths, sourceListUuid, song)
    }
  } finally {
    runtime.isProgressing = false
  }
}

const resolvePlaybackSourceLibraryName = (
  listUuid = runtime.playingData.playingSongListUUID,
  song = runtime.playingData.playingSong
): 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | '' =>
  resolvePlaybackSourceLibraryNameForSong(runtime, listUuid, song)

const handleRekordboxXmlExport = async () => {
  if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) return
  const song = runtime.playingData.playingSong
  if (!song) return
  const sourceListUuid = runtime.playingData.playingSongListUUID
  if (await blockIfProgressing()) return
  if (isNeteaseStreamSong(song)) {
    closeMoreMenu()
    await exportStreamingTracksToRekordboxXml({
      tracks: [song],
      songListUUID: sourceListUuid || ''
    })
    return
  }
  const sourceLibraryName = resolvePlaybackSourceLibraryName(sourceListUuid, song)
  if (!sourceLibraryName) {
    await confirm({
      title: t('rekordboxXmlExport.failureTitle'),
      content: [t('rekordboxXmlExport.unsupportedSource')],
      confirmShow: false
    })
    return
  }
  closeMoreMenu()
  runtime.isProgressing = true
  try {
    const effectiveSourceUuid = resolvePlaybackEffectiveSourceUuid(sourceListUuid, song)
    const summary = await openRekordboxXmlExportForSelectedTracks({
      tracks: [song],
      sourceLibraryName,
      songListUUID: effectiveSourceUuid
    })
    if (summary?.removedSetItemIds?.length) {
      syncRemovedPlaybackSourceItemIds(runtime, summary.removedSetItemIds, sourceListUuid, song)
    } else if (summary && summary.mode === 'move' && summary.sourceFilePaths.length > 0) {
      syncRemovedPlaybackSourcePaths(runtime, summary.sourceFilePaths, sourceListUuid, song)
    }
  } finally {
    runtime.isProgressing = false
  }
}

const exportTrackLabel = computed(() =>
  isReadOnlyPlaybackSource.value ? t('tracks.exportTracksCopyOnly') : t('tracks.exportTracks')
)
const canDeleteAllAbove = computed(() => {
  if (isReadOnlyPlaybackSource.value) return false
  const listUuid = String(runtime.playingData.playingSongListUUID || '')
  return !!resolvePlaybackDeleteAllAboveTarget({
    listUuid,
    listData: runtime.playingData.playingSongListData,
    playingSong: runtime.playingData.playingSong,
    libraryType: resolvePlaybackDeleteAllAboveLibraryType(
      runtime,
      listUuid,
      runtime.playingData.playingSong
    ),
    caseInsensitiveFilePath: isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
  })
})

onUnmounted(() => {
  if (runtime.activeMenuUUID === uuid) runtime.activeMenuUUID = ''
})

const mediaSession = usePlayerMediaSession({
  runtime,
  isPlaying,
  onPlay: () => emits('play'),
  onPause: () => emits('pause'),
  onPreviousSong: () => emits('previousSong'),
  onNextSong: () => emits('nextSong')
})
const hasPrev = computed(() =>
  props.hasPrev !== undefined ? props.hasPrev : mediaSession.hasPrev.value
)
const hasNext = computed(() =>
  props.hasNext !== undefined ? props.hasNext : mediaSession.hasNext.value
)
</script>
<template>
  <div
    class="playerControlsRoot"
    :class="{ 'playerControlsRoot--compact': props.hidePlaybackControls }"
  >
    <div class="playerControls unselectable">
      <template v-if="!props.hidePlaybackControls">
        <span ref="previousSongRef" class="buttonIconAnchor">
          <button
            type="button"
            class="buttonIcon"
            :disabled="!hasPrev"
            :aria-label="hasPrev ? t('player.previous') : t('player.alreadyFirstTrack')"
            @click="handlePreviousSong()"
          >
            <img :src="previousSong" draggable="false" />
          </button>
        </span>
        <bubbleBox
          :dom="previousSongRef || undefined"
          :title="hasPrev ? t('player.previous') : t('player.alreadyFirstTrack')"
          :shortcut="hasPrev ? 'W / ↑' : ''"
        />
        <span ref="fastBackwardRef" class="buttonIconAnchor">
          <button
            type="button"
            class="buttonIcon"
            :aria-label="fastBackwardLabel"
            @pointerdown="handleFastBackward($event)"
            @lostpointercapture="stopTransportRepeat()"
            @keydown.enter="handleTransportButtonKeydown('fastBackward', $event)"
            @keydown.space="handleTransportButtonKeydown('fastBackward', $event)"
            @keyup.enter="stopTransportRepeat()"
            @keyup.space="stopTransportRepeat()"
            @blur="stopTransportRepeat()"
          >
            <img :src="fastBackward" draggable="false" />
          </button>
        </span>
        <bubbleBox
          :dom="fastBackwardRef || undefined"
          :title="fastBackwardLabel"
          shortcut="A / ←"
          :secondary-shortcut="previousSectionShortcut"
        />
        <button
          ref="playPauseRef"
          type="button"
          class="buttonIcon"
          :aria-label="t(isPlaying ? 'player.pause' : 'player.play')"
          :aria-pressed="isPlaying"
          @click="isPlaying ? handlePause() : handlePlay()"
        >
          <img :src="isPlaying ? pause : play" draggable="false" />
        </button>
        <bubbleBox
          :dom="playPauseRef || undefined"
          :title="t(isPlaying ? 'player.pause' : 'player.play')"
          shortcut="Space"
        />
        <span ref="fastForwardRef" class="buttonIconAnchor">
          <button
            type="button"
            class="buttonIcon"
            :aria-label="fastForwardLabel"
            @pointerdown="handleFastForward($event)"
            @lostpointercapture="stopTransportRepeat()"
            @keydown.enter="handleTransportButtonKeydown('fastForward', $event)"
            @keydown.space="handleTransportButtonKeydown('fastForward', $event)"
            @keyup.enter="stopTransportRepeat()"
            @keyup.space="stopTransportRepeat()"
            @blur="stopTransportRepeat()"
          >
            <img :src="fastForward" draggable="false" />
          </button>
        </span>
        <bubbleBox
          :dom="fastForwardRef || undefined"
          :title="fastForwardLabel"
          shortcut="D / →"
          :secondary-shortcut="nextSectionShortcut"
        />
        <span ref="nextSongRef" class="buttonIconAnchor">
          <button
            type="button"
            class="buttonIcon"
            :disabled="!hasNext"
            :aria-label="hasNext ? t('player.next') : t('player.alreadyLastTrack')"
            @click="handleNextSong()"
          >
            <img :src="nextSong" draggable="false" />
          </button>
        </span>
        <bubbleBox
          :dom="nextSongRef || undefined"
          :title="hasNext ? t('player.next') : t('player.alreadyLastTrack')"
          :shortcut="hasNext ? 'S / ↓' : ''"
        />
      </template>
      <button
        v-if="localPlayerActionsAllowed(runtime.playingData.playingSong)"
        ref="moreButtonRef"
        type="button"
        class="buttonIcon moreButton"
        :aria-label="t('player.moreTrackActions')"
        :aria-expanded="props.variant === 'main' ? moreMenuShow : props.miniMoreMenuOpen"
        @click.stop="handleMoreButtonClick()"
      >
        <img :src="moreAsset" alt="" draggable="false" />
      </button>
      <bubbleBox :dom="moreButtonRef || undefined" :title="t('player.moreTrackActions')" />
      <template v-if="props.variant === 'main'">
        <button
          ref="miniWindowRef"
          type="button"
          class="buttonIcon miniWindowButton"
          :aria-label="t('player.miniWindowOpen')"
          @click.stop="emits('toggleMiniWindow')"
        >
          <span class="miniWindowIcon" aria-hidden="true"></span>
        </button>
        <bubbleBox :dom="miniWindowRef || undefined" :title="t('player.miniWindowOpen')" />
      </template>
    </div>
    <Teleport to="body">
      <transition name="fade">
        <div
          v-if="moreMenuShow && localPlayerActionsAllowed(runtime.playingData.playingSong)"
          ref="moreMenuRef"
          class="moreMenu unselectable"
          role="menu"
          tabindex="-1"
          :aria-label="t('player.moreTrackActions')"
          :style="moreMenuPopoverStyle"
          @click.stop
          @keydown="handleMoreMenuKeydown"
        >
          <!-- 网易云歌单里的这一首：下载/删除本地文件，其余动作和歌单右键同一套 -->
          <div
            v-if="isStreamOnlySong"
            style="padding: 5px 5px; border-bottom: 1px solid var(--border)"
          >
            <button
              v-if="streamOnlyDownloaded === false"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.runLocal('download')"
            >
              <span>{{ t('netease.downloadToLocal') }}</span>
            </button>
            <button
              v-if="streamOnlyDownloaded"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.runLocal('delete')"
            >
              <span>{{ t('netease.removeLocalFile') }}</span>
            </button>
            <button
              v-if="streamingMenu.origin.value?.id === 'downloaded' && canDeleteAllAbove"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="delAllAbove()"
            >
              <span>{{ t('tracks.deleteAllAbove') }}</span>
            </button>
            <button
              v-if="streamOnlyCanRemoveFromPlaylist"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.runLocal('remove')"
            >
              <span>{{ t('netease.removeFromPlaylist') }}</span>
            </button>
          </div>
          <div v-else style="padding: 5px 5px; border-bottom: 1px solid var(--border)">
            <button type="button" role="menuitem" class="menuButton" @click="exportTrack()">
              <span>{{ exportTrackLabel }}</span>
            </button>
          </div>
          <div
            v-if="isStreamOnlySong"
            style="padding: 5px 5px; border-bottom: 1px solid var(--border)"
          >
            <button type="button" role="menuitem" class="menuButton" @click="exportTrack()">
              <span>{{ t('tracks.exportTracksCopyOnly') }}</span>
            </button>
          </div>
          <div style="padding: 5px 5px; border-bottom: 1px solid var(--border)">
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="
                streamingMenu.run('rekordboxDesktop.menuCreatePlaylistFromSelectedTracks', () =>
                  handleDesktopPlaylist('rekordbox')
                )
              "
            >
              <span>{{ t('rekordboxDesktop.menuCreatePlaylistFromSelectedTracks') }}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="
                streamingMenu.run('library.writeToSeratoPlaylist', () =>
                  handleDesktopPlaylist('serato')
                )
              "
            >
              <span>{{ t('library.writeToSeratoPlaylist') }}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="
                streamingMenu.run('library.writeToTraktorPlaylist', () =>
                  handleDesktopPlaylist('traktor')
                )
              "
            >
              <span>{{ t('library.writeToTraktorPlaylist') }}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="
                streamingMenu.run('library.writeToEngineDjPlaylist', () =>
                  handleDesktopPlaylist('engineDj')
                )
              "
            >
              <span>{{ t('library.writeToEngineDjPlaylist') }}</span>
            </button>
            <button
              v-if="!isReadOnlyPlaybackSource"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="
                streamingMenu.run(
                  'rekordboxXmlExport.menuExportSelectedTracks',
                  handleRekordboxXmlExport
                )
              "
            >
              <span>{{ t('rekordboxXmlExport.menuExportSelectedTracks') }}</span>
            </button>
          </div>
          <div style="padding: 5px 5px; border-bottom: 1px solid var(--border)">
            <button
              v-if="!isReadOnlyPlaybackSource && !isStreamOnlySong"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="moveToListLibrary()"
            >
              <span>{{ t('library.moveToFilter') }}</span>
              <span class="shortcut">
                <span class="shortcut-icon" aria-hidden="true"></span><span>Q</span>
              </span>
            </button>
            <button
              v-if="!isReadOnlyPlaybackSource && !isStreamOnlySong"
              ref="moveToCuratedRef"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="moveToLikeLibrary()"
            >
              <span>{{ t('library.moveToCurated') }}</span>
              <span class="shortcut">
                <span class="shortcut-icon" aria-hidden="true"></span><span>E</span>
              </span>
            </button>
            <bubbleBox
              v-if="quickMoveShortcut"
              :dom="moveToCuratedRef"
              :offset="18"
              :title="t('library.moveToCurated')"
              shortcut="E"
              :secondary-shortcut="quickMoveShortcut"
            />
            <button type="button" role="menuitem" class="menuButton" @click="copyToListLibrary()">
              <span>{{ t('library.copyToFilter') }}</span>
              <span v-if="isReadOnlyPlaybackSource" class="shortcut">
                <span class="shortcut-icon" aria-hidden="true"></span><span>Q</span>
              </span>
            </button>
            <button type="button" role="menuitem" class="menuButton" @click="copyToLikeLibrary()">
              <span>{{ t('library.copyToCurated') }}</span>
              <span v-if="isReadOnlyPlaybackSource" class="shortcut">
                <span class="shortcut-icon" aria-hidden="true"></span><span>E</span>
              </span>
            </button>
            <button type="button" role="menuitem" class="menuButton" @click="moveToSetLibrary()">
              <span>{{ t('library.addToSet') }}</span>
            </button>
            <button
              v-if="isReadOnlyPlaybackSource || isStreamOnlySong"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="moveToMixtapeLibrary()"
            >
              <span>{{ t('library.addToMixtapeByCopy') }}</span>
            </button>
          </div>
          <div
            v-if="
              !isStreamOnlySong &&
              (!isReadOnlyPlaybackSource ||
                isEditablePioneerUsbSong(runtime.playingData.playingSong))
            "
            style="padding: 5px 5px; border-bottom: 1px solid var(--border)"
          >
            <button type="button" role="menuitem" class="menuButton" @click="delSong()">
              <span>{{ t(audition ? 'tracks.removeFromAudition' : 'tracks.deleteTracks') }}</span>
              <span class="shortcut">
                <span class="shortcut-icon" aria-hidden="true"></span><span>F</span>
              </span>
            </button>
            <button
              v-if="canDeleteAllAbove"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="delAllAbove()"
            >
              <span>{{
                t(audition ? 'tracks.removeAboveFromAudition' : 'tracks.deleteAllAbove')
              }}</span>
            </button>
          </div>
          <div
            v-if="!isStreamOnlySong || streamOnlyDownloaded"
            style="padding: 5px 5px; border-bottom: 1px solid var(--border)"
          >
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.run('reveal', showInFileExplorer)"
            >
              <span>{{ t('tracks.showInFileExplorer') }}</span>
            </button>
          </div>
          <PlayerMusicSearchMenu :song="runtime.playingData.playingSong" @close="closeMoreMenu" />
          <div style="padding: 5px 5px; border-bottom: 1px solid var(--border)">
            <button type="button" role="menuitem" class="menuButton" @click="handleSimilarTracks()">
              <span>{{ t('similarTracks.menu') }}</span>
            </button>
          </div>
          <div
            v-if="!isStreamOnlySong"
            style="padding: 5px 5px; border-bottom: 1px solid var(--border)"
          >
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="handleAutoFillMetadata()"
            >
              <span>{{ t('metadata.autoFillMenu') }}</span>
            </button>
            <button type="button" role="menuitem" class="menuButton" @click="handleEditMetadata()">
              <span>{{ t('tracks.editMetadata') }}</span>
            </button>
          </div>
          <div
            v-if="!isStreamOnlySong"
            style="padding: 5px 5px; border-bottom: 1px solid var(--border)"
          >
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="handleAnalyzeCurrentSongFingerprint()"
            >
              <span>{{ t('fingerprints.analyzeAndAdd') }}</span>
            </button>
          </div>
          <div style="padding: 5px 5px; border-bottom: 1px solid var(--border)">
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.run('tracks.convertFormat', handleConvertFormat)"
            >
              <span>{{ t('tracks.convertFormat') }}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.run('bpmFix.menu', handleBpmFix)"
            >
              <span>{{ t('bpmFix.menu') }}</span>
            </button>
          </div>
          <div style="padding: 5px 5px">
            <button
              v-if="(!isStreamOnlySong || streamOnlyDownloaded) && !isReadOnlyDesktopAnalysisSource"
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.run('tracks.clearTrackCache', handleClearTrackCache)"
            >
              <span>{{ t('tracks.clearTrackCache') }}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              class="menuButton"
              @click="streamingMenu.run('stemSeparation.menu', handleStemSeparation)"
            >
              <span>{{ t('stemSeparation.menu') }}</span>
            </button>
          </div>
        </div>
      </transition>
    </Teleport>
  </div>
</template>
<style scoped lang="scss" src="./playerControls.scss"></style>
