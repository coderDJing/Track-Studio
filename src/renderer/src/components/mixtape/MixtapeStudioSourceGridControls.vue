<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { studioSourceGridRevision, type StudioSourceGrid } from '@shared/mixtapeStudioSourceGrid'
import { projectSongBeatGridMapV2ToFixedGrid } from '@shared/songBeatGridMapV2'
import type { useMixtape } from '../../composables/useMixtape'
import type { useTransitionAudition } from '../../composables/mixtape/useTransitionAudition'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import BaseSelect, { type SelectOption } from '../BaseSelect.vue'
import { listTransitionRanges } from '../../composables/mixtape/transitionDirectory'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  audition: ReturnType<typeof useTransitionAudition>
}>()
const emit = defineEmits<{ error: [message: string] }>()
const { t } = useI18n()
const shown = ref(false)
const busy = ref(false)
const selectedId = ref('')
const pending = computed(() => {
  const tracks = new Map(props.mix.tracks.value.map((track) => [track.id, track]))
  return props.mix.mixtapeRawItems.value.flatMap(({ id, availableGrid }) => {
    const track = id ? tracks.get(id) : undefined
    return track && availableGrid ? [{ track, grid: availableGrid }] : []
  })
})
const selected = computed(
  () => pending.value.find(({ track }) => track.id === selectedId.value) ?? pending.value[0]
)
const displayedTrack = computed({
  get: () => selected.value?.track.id ?? '',
  set: (id: string) => {
    selectedId.value = id
  }
})
const trackOptions = computed<SelectOption[]>(() =>
  pending.value.map(({ track }) => ({
    value: track.id,
    label: props.mix.resolveTrackTitle(track)
  }))
)

function stopGridPreview() {
  if (props.audition.session.value?.trackOverrides) props.audition.close()
}

function withLibraryGrid(track: MixtapeTrack, grid: StudioSourceGrid): MixtapeTrack {
  const projection = projectSongBeatGridMapV2ToFixedGrid(grid.beatGridMap)!
  return {
    ...track,
    ...projection,
    beatGridMap: grid.beatGridMap,
    timeBasisOffsetMs: grid.timeBasisOffsetMs,
    gridBaseBpm: projection.bpm,
    originalBpm: projection.bpm
  }
}

watch(selected, (next, previous) => {
  if (!next) shown.value = false
  if (next?.grid !== previous?.grid) stopGridPreview()
})

function auditionGrid(updated: boolean) {
  if (!selected.value) return
  const { track, grid } = selected.value
  const mix = props.mix
  const layout = mix.laneTracks.value.flat()
  const item = layout.find((entry) => entry.track.id === track.id)
  const projection = projectSongBeatGridMapV2ToFixedGrid(grid.beatGridMap)
  if (!item || !projection) return
  const range = listTransitionRanges(layout, mix.resolveTrackDurationSeconds).find((row) =>
    row.items.some((entry) => entry.track.id === track.id)
  ) ?? {
    start: item.startSec,
    end:
      item.startSec +
      Math.min(mix.resolveTrackDurationSeconds(track), (8 * 4 * 60) / projection.bpm),
    items: [item]
  }
  const trackOverrides = updated ? new Map([[track.id, withLibraryGrid(track, grid)]]) : undefined
  props.audition.open(range, (range.start + range.end) / 2, { fullLength: true, trackOverrides })
}

async function applyGrid() {
  const target = selected.value
  if (!target || busy.value) return
  const { track, grid } = target
  const mix = props.mix
  const playlistId = mix.mixtapePlaylistId.value
  busy.value = true
  try {
    const ok = await window.electron.ipcRenderer.invoke('mixtape:studio-apply-source-grids', {
      playlistId,
      changes: [{ itemId: track.id, revision: studioSourceGridRevision(grid) }]
    })
    if (mix.mixtapePlaylistId.value !== playlistId) return
    if (!ok) {
      const { items } = (await window.electron.ipcRenderer.invoke('mixtape:list', {
        playlistId,
        readOnly: true
      })) as { items: typeof mix.mixtapeRawItems.value }
      const fresh = items.find((item) => item.id === track.id)
      mix.mixtapeRawItems.value = mix.mixtapeRawItems.value.map((item) =>
        item.id === track.id ? { ...item, availableGrid: fresh?.availableGrid } : item
      )
      throw new Error('MIXTAPE_SOURCE_GRID_CHANGED')
    }
    props.audition.close()
    mix.handleTransportStop()
    mix.tracks.value = mix.tracks.value.map((current) =>
      current.id === track.id ? withLibraryGrid(current, grid) : current
    )
    mix.mixtapeRawItems.value = mix.mixtapeRawItems.value.map((item) =>
      item.id === track.id ? { ...item, canonicalGrid: grid, availableGrid: undefined } : item
    )
    mix.refreshMixtapeTrackDerivedUi()
  } catch {
    emit('error', t('mixtape.studio.sourceGridError'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="selected" class="studio-source-grid" @keydown.esc.stop="shown = false">
    <button type="button" :aria-expanded="shown" @click="shown = !shown">
      {{ t('mixtape.studio.sourceGridAvailable', { count: pending.length }) }}
    </button>
    <section v-if="shown" class="studio-source-grid-panel">
      <BaseSelect
        size="compact"
        width="100%"
        :dropdown-min-width="200"
        :model-value="displayedTrack"
        :options="trackOptions"
        :aria-label="t('mixtape.studio.sourceGridTrack')"
        @update:model-value="displayedTrack = String($event ?? '')"
      />
      <div class="studio-source-grid-actions">
        <button type="button" :disabled="busy" @click="auditionGrid(false)">
          {{ t('mixtape.studio.sourceGridCurrent') }}
        </button>
        <button type="button" :disabled="busy" @click="auditionGrid(true)">
          {{ t('mixtape.studio.sourceGridPreview') }}
        </button>
        <button type="button" :disabled="busy || mix.outputRunning.value" @click="applyGrid">
          {{ t('mixtape.studio.sourceGridApply') }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.studio-source-grid {
  position: relative;
  flex: 0 0 auto;
}
.studio-source-grid-panel {
  position: absolute;
  z-index: 20;
  right: 0;
  bottom: calc(100% + 10px);
  width: max-content;
  max-width: calc(100vw - 32px);
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
}
.studio-source-grid-actions {
  display: flex;
  gap: 5px;
}
button {
  min-height: 24px;
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
}
button:not(:disabled) {
  cursor: pointer;
}
button:hover,
button[aria-expanded='true'] {
  background: color-mix(in srgb, var(--studio-amber) 20%, var(--bg-elev));
}
button:disabled {
  opacity: 0.5;
}
</style>
