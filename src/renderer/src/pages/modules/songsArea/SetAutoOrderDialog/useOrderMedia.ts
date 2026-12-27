import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import { normalizeAnalysisBpmRangeId } from '@shared/analysisBpmRange'
import { getSetAutoOrderEnergy, type SetAutoOrderSong } from '@shared/setAutoOrder'
import { t } from '@renderer/utils/translate'
import { queueManualKeyAnalysisBatch } from '@renderer/utils/manualKeyAnalysis'
import { prepareDjFrkbAnalysis } from '@renderer/utils/djFrkbAnalysis'
import { auditionOrderPair } from '@renderer/composables/orderAudition'
import { useWaveformPreview } from '../SongListRows/useWaveformPreview'
import type { UsbOrderSession } from '../../pioneerSongsArea/usbOrderSession'

type Row = { song: SetAutoOrderSong; isHint?: boolean }
type BatchEnd = { batchId?: string; canceled?: boolean; failed?: number }
export function useOrderMedia(
  props: { playlistUuid: string; pane?: SongsAreaPaneKey; usb?: UsbOrderSession },
  preview: Readonly<Ref<Row[]>>,
  visible: Readonly<Ref<Row[]>>,
  selected: Ref<string[]>,
  inspecting: Readonly<Ref<number>>,
  notice: Ref<string>,
  refresh: () => Promise<void>
) {
  const runtime = useRuntimeStore()
  const pane = runtime.songsAreaPanels.panes[props.pane ?? 'single']
  const suspended = ref(false),
    analyzing = ref(false),
    switching = ref(false)
  let disposed = false
  const extra = shallowRef<ISongInfo[]>([])
  const library = runtime.libraryTree.uuid
  const onSource = () =>
    library === runtime.libraryTree.uuid && pane.songListUUID === props.playlistUuid
  // SET preview includes filtered-out rows. Resolve their audio from the complete
  // playlist, keeping file paths out of the bridge-candidate IPC response.
  watch(
    () => preview.value.length,
    async (count) => {
      if (
        !count ||
        props.usb ||
        !onSource() ||
        count <= pane.songInfoArr.length ||
        extra.value.length
      )
        return
      try {
        const result: { scanData: ISongInfo[] } = await window.electron.ipcRenderer.invoke(
          'setList:load-items',
          props.playlistUuid,
          { requireComplete: true }
        )
        if (!disposed && onSource()) extra.value = result.scanData
      } catch {
        if (!disposed) notice.value = t('playlist.scanIncomplete')
      }
    }
  )
  const media = computed(() => {
    const list = props.usb
      ? props.usb.media()
      : onSource()
        ? [...extra.value, ...pane.songInfoArr]
        : []
    return new Map<string, ISongInfo>(
      list.flatMap((s) => (s.setItemId ? [[s.setItemId, s] as const] : []))
    )
  })
  const visibleSongsWithIndex = computed(() =>
    suspended.value
      ? []
      : visible.value.flatMap((row, idx) => {
          const song = media.value.get(row.song.setItemId)
          return song && !row.isHint ? [{ song, idx }] : []
        })
  )
  const wave = useWaveformPreview({
    visibleSongsWithIndex,
    visibleColumns: shallowRef([
      { columnName: t('columns.waveformPreview'), key: 'waveformPreview', show: true, width: 116 }
    ]),
    sourceLibraryName: ref(props.usb ? 'PioneerDeviceLibrary' : 'SetLibrary'),
    sourceSongListUUID: ref(props.playlistUuid),
    sourcePaneKey: ref(props.pane ?? ''),
    songListRootDir: ref(undefined),
    externalWaveformRootPath: ref(props.usb?.rootPath),
    actualVisibleStartIndex: ref(0),
    actualVisibleEndIndex: computed(() => visible.value.length)
  })
  let listening = false
  const stop = () => {
    if (listening) wave.stopWaveformPreview()
    listening = false
  }
  const bindings = {
    setWaveformCanvasRef: wave.setWaveformCanvasRef,
    isWaveformPreviewActive: wave.isWaveformPreviewActive,
    getWaveformPlaceholderText: wave.getWaveformPlaceholderText,
    getWaveformPlaceholderTitle: wave.getWaveformPlaceholderTitle,
    getWaveformPreviewPlayheadStyle: wave.getWaveformPreviewPlayheadStyle,
    widthPx: 116,
    canPreviewWaveform: true,
    handleWaveformClick: (song: ISongInfo, event: MouseEvent) => {
      if (event.button !== 0 || song.fileMissing || !song.filePath) return
      listening = true
      wave.requestWaveformPreview(song, wave.getWaveformClickPercent(song.filePath, event.clientX))
    },
    handleWaveformStopClick: () => {
      wave.stopWaveformPreview()
      listening = false
    },
    handleHotCueClick: (song: ISongInfo, sec: number) => {
      if (song.fileMissing) return
      listening = true
      wave.requestWaveformPreviewAtSeconds(song, sec)
    }
  }
  const missing = computed(() =>
    Array.from(
      new Set(
        preview.value.flatMap(({ song }) => {
          if (
            getSetAutoOrderEnergy(song) !== undefined ||
            song.fileMissing ||
            song.neteasePendingDownload
          )
            return []
          const path = media.value.get(song.setItemId)?.filePath
          return path ? [path] : []
        })
      )
    )
  )
  const pairIndex = computed(() => {
    if (inspecting.value > 0 && inspecting.value < preview.value.length) return inspecting.value - 1
    const pos = preview.value.findIndex((row) => selected.value.includes(row.song.setItemId))
    return Math.min(Math.max(0, pos), preview.value.length - 2)
  })
  const pair = computed(() =>
    preview.value.slice(pairIndex.value, pairIndex.value + 2).flatMap(({ song }) => {
      const item = media.value.get(song.setItemId)
      if (!item?.filePath || item.fileMissing || item.neteasePendingDownload) return []
      const playable = { ...item }
      if (props.usb) delete playable.setItemId
      return [playable]
    })
  )
  async function audition() {
    if (switching.value || pair.value.length !== 2) return
    stop()
    switching.value = true
    try {
      if (
        await auditionOrderPair(
          props.playlistUuid,
          pair.value,
          () => !disposed && runtime.mainWindowBrowseMode === 'horizontal'
        )
      )
        suspended.value = true
      else notice.value = t('playlist.orderDeckFailed')
    } catch {
      notice.value = t('playlist.orderDeckFailed')
    } finally {
      switching.value = false
    }
  }
  let batch: string | undefined
  const early = new Map<string, BatchEnd>()
  async function done(_event: unknown, info?: BatchEnd) {
    if (disposed || !analyzing.value || !info?.batchId) return
    if (!batch) {
      early.set(info.batchId, info)
      return
    }
    if (info.batchId !== batch) return
    batch = undefined
    try {
      if (!info.canceled) {
        await props.usb?.refresh()
        await nextTick()
        if (!disposed) await refresh()
      }
      if (info.canceled || info.failed) notice.value = t('playlist.orderAnalysisIncomplete')
    } catch {
      notice.value = t('playlist.orderAnalysisIncomplete')
    } finally {
      analyzing.value = false
      early.clear()
    }
  }
  async function analyze() {
    const files = missing.value
    if (analyzing.value || !files.length) return
    analyzing.value = true
    notice.value = ''
    try {
      if (props.usb && !(await prepareDjFrkbAnalysis([...media.value.values()], files))) {
        analyzing.value = false
        return
      }
      if (disposed) return
      const result = await queueManualKeyAnalysisBatch(
        files,
        'playlist.orderEnergy',
        normalizeAnalysisBpmRangeId(runtime.setting.analysisBpmRange),
        {
          analysisTargets: {
            energy: true,
            bpm: false,
            key: false,
            structure: false,
            waveform: false
          }
        }
      )
      if (!result.batchId || !result.queued || result.blocked)
        throw new Error('Analysis not scheduled')
      batch = result.batchId
      if (early.has(batch)) await done(null, early.get(batch))
    } catch {
      analyzing.value = false
      notice.value = t('playlist.orderAnalysisIncomplete')
    }
  }
  onMounted(() => window.electron.ipcRenderer.on('key-analysis:manual-batch-end', done))
  onUnmounted(() => {
    disposed = true
    stop()
    window.electron.ipcRenderer.removeListener('key-analysis:manual-batch-end', done)
  })
  return {
    bindings,
    media,
    suspended,
    analyzing,
    switching,
    missing,
    pair,
    pairIndex,
    audition,
    stopWaveform: stop,
    analyze
  }
}
