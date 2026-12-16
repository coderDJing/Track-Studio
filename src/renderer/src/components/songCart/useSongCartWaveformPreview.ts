import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import type { SongCartItem } from '@shared/songCart'
import { useWaveformPreview } from '@renderer/pages/modules/songsArea/SongListRows/useWaveformPreview'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'
import { canPreviewSongCartItem } from '@renderer/utils/songCart/songCartOrigin'

export function useSongCartWaveformPreview(params: {
  isOpen: Readonly<Ref<boolean>>
  items: Readonly<Ref<readonly SongCartItem[]>>
  unavailable: Readonly<Ref<Record<string, string>>>
  renderWidth: Readonly<Ref<number>>
}) {
  const ownedPreviewFilePath = ref('')

  const previewableSongs = computed(() =>
    params.isOpen.value
      ? params.items.value
          .map((item, idx) => ({ item, idx }))
          .filter(({ item }) => canPreviewSongCartItem(item) && !params.unavailable.value[item.id])
      : []
  )

  const visibleSongsWithIndex = computed(() =>
    previewableSongs.value.map(({ item, idx }) => ({ song: item.song, idx }))
  )

  const visibleColumns = computed<ISongsAreaColumn[]>(() =>
    params.isOpen.value
      ? [
          {
            key: 'waveformPreview',
            columnName: 'waveformPreview',
            show: true,
            width: Math.max(120, Math.round(params.renderWidth.value || 236))
          }
        ]
      : []
  )

  const actualVisibleStartIndex = computed(() => 0)
  const actualVisibleEndIndex = computed(() => params.items.value.length)
  const sourceLibraryName = computed(() => 'SongCart')
  const sourceSongListUUID = computed(() => 'song-cart')
  const sourcePaneKey = computed(() => '' as const)
  const songListRootDir = computed(() => '')
  const externalWaveformRootPath = computed(() => undefined)

  const waveform = useWaveformPreview({
    visibleSongsWithIndex,
    visibleColumns,
    sourceLibraryName,
    sourceSongListUUID,
    sourcePaneKey,
    songListRootDir,
    externalWaveformRootPath,
    actualVisibleStartIndex,
    actualVisibleEndIndex
  })

  const handleWaveformClick = (item: SongCartItem, event: MouseEvent) => {
    if (event.button !== 0) return
    if (!canPreviewSongCartItem(item) || params.unavailable.value[item.id]) return
    const filePath = String(item.song?.filePath || '').trim()
    if (!filePath) return
    ownedPreviewFilePath.value = filePath
    const percent = waveform.getWaveformClickPercent(filePath, event.clientX)
    waveform.requestWaveformPreview(item.song, percent)
  }

  const handleWaveformHotCueClick = (item: SongCartItem, sec: number) => {
    if (!canPreviewSongCartItem(item) || params.unavailable.value[item.id]) return
    const filePath = String(item.song?.filePath || '').trim()
    if (!filePath) return
    ownedPreviewFilePath.value = filePath
    waveform.requestWaveformPreviewAtSeconds(item.song, sec)
  }

  const handleWaveformStopClick = (event: MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    ownedPreviewFilePath.value = ''
    waveform.stopWaveformPreview()
  }

  const stopOwnedPreview = () => {
    if (!ownedPreviewFilePath.value) return
    ownedPreviewFilePath.value = ''
    waveform.stopWaveformPreview()
  }

  const handlePreviewState = (payload?: {
    active?: boolean
    filePath?: string | null
    sourceSongListUUID?: string
  }) => {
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
    if (
      (payload.sourceSongListUUID && payload.sourceSongListUUID !== 'song-cart') ||
      (payload.filePath && !sameRendererFilePath(ownedPreviewFilePath.value, payload.filePath))
    ) {
      ownedPreviewFilePath.value = ''
    }
  }

  watch(params.isOpen, (open) => {
    if (!open) stopOwnedPreview()
  })

  watch(previewableSongs, (entries) => {
    if (!ownedPreviewFilePath.value) return
    const stillPresent = entries.some(({ item }) =>
      sameRendererFilePath(item.song?.filePath, ownedPreviewFilePath.value)
    )
    if (!stillPresent) {
      stopOwnedPreview()
    }
  })

  emitter.on('waveform-preview:state', handlePreviewState)
  onBeforeUnmount(() => {
    emitter.off('waveform-preview:state', handlePreviewState)
    stopOwnedPreview()
  })

  return {
    ...waveform,
    handleWaveformClick,
    handleWaveformHotCueClick,
    handleWaveformStopClick,
    stopOwnedPreview
  }
}
