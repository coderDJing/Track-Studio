import { computed, ref, watch, type Ref } from 'vue'
import { useRuntimeStore } from '../../stores/runtime'
import type { useMixtape } from '../useMixtape'
import type { MixtapeTrack } from './types'
import { useCoverThumbnails } from '../../pages/modules/songsArea/SongListRows/useCoverThumbnails'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'

export function useTracklistDetails(
  mix: ReturnType<typeof useMixtape>,
  table: Readonly<Ref<HTMLTableElement | null>>,
  rows: Ref<{ track: MixtapeTrack; startSec: number }[]>
) {
  const runtime = useRuntimeStore()
  const first = ref(0),
    count = ref(0)
  watch(
    table,
    (element, _, cleanup) => {
      const panel = element?.closest<HTMLElement>('.studio-panel')
      if (!panel || !element) {
        count.value = 0
        return
      }
      function measure() {
        if (!panel || !element) return
        const h = element.tBodies[0]?.rows[0]?.getBoundingClientRect().height
        if (!h) {
          count.value = 0
          return
        }
        first.value = Math.max(0, Math.floor(panel.scrollTop / h) - 2)
        count.value = Math.ceil(panel.clientHeight / h) + 4
      }
      const observer = new ResizeObserver(measure)
      observer.observe(element)
      observer.observe(panel)
      panel.addEventListener('scroll', measure, { passive: true })
      measure()
      cleanup(() => {
        observer.disconnect()
        panel.removeEventListener('scroll', measure)
      })
    },
    { flush: 'post' }
  )
  const songs = computed(() =>
    rows.value.map(({ track }) => ({ filePath: track.mashupSourcePath || track.filePath }))
  )
  const last = computed(() => Math.min(songs.value.length, first.value + count.value))
  const covers = useCoverThumbnails({
    songs,
    actualStartIndex: first,
    actualEndIndex: last,
    startIndex: first,
    endIndex: last,
    visibleCount: count,
    visibleSongsWithIndex: computed(() =>
      songs.value.slice(first.value, last.value).map((song, i) => ({ song, idx: first.value + i }))
    ),
    sessionIdentity: mix.mixtapePlaylistId,
    thumbnailSize: 64,
    platform: computed(() => runtime.setting.platform)
  })
  const speeds = computed(() => {
    const data = new Map<string, { percent: string; hint: string; warn: boolean }>()
    for (const { track, startSec } of rows.value.slice(first.value, last.value)) {
      const source =
        track.beatGridMap?.clips[0]?.bpm || track.gridBaseBpm || track.originalBpm || track.bpm
      const duration = mix.resolveTrackSourceDurationSeconds(track)
      if (!source || source <= 0 || !duration) continue
      const snapshot = buildTrackRuntimeTempoSnapshot({
        track: track.startSec === startSec ? track : { ...track, startSec },
        sourceDurationSec: duration
      })
      const target = snapshot.timeMap.sampleBpmAtLocal(0)
      if (!(target > 0)) continue
      const change = Math.round((target / source - 1) * 1000) / 10
      const warn = Math.abs(change) > 10
      const percent = (change > 0 ? '+' : '') + change + '%'
      const hint =
        mix.t('mixtape.studio.trackSpeedHint', {
          source: mix.formatTrackBpm(source),
          target: mix.formatTrackBpm(target),
          percent
        }) + (warn ? ' · ' + mix.t('mixtape.studio.trackSpeedWarn') : '')
      data.set(track.id, { percent, hint, warn })
    }
    return data
  })
  return { covers, speeds }
}
