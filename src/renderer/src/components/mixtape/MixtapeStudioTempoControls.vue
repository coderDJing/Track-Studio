<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  arrangementLayoutKey,
  arrangementTempoKey,
  readStudioTempoPreset
} from '@shared/mixtapeArrangement'
import type { StudioTempoPreset } from '@shared/mixtapeArrangement'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import { buildStudioTempoPlan } from '../../composables/mixtape/mixtapeStudioTempo'
import { createMixtapeMasterGrid } from '../../composables/mixtape/mixtapeMasterGrid'
import { applyMixtapeGlobalTempoTargetsToTracks } from '../../composables/mixtape/mixtapeGlobalTempoModel'
import {
  applyMixtapeGlobalTempoSnapshot,
  readMixtapeGlobalTempoSnapshot,
  mixtapeStudioTempoPreset
} from '../../composables/mixtape/mixtapeGlobalTempoState'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  record: ReturnType<typeof useMixtapePageUi>['pushExternalUndoStep']
  disabled: boolean
}>()
const { t } = useI18n()
const open = ref(false)
const busy = ref(false)
const error = ref(false)
const selection = ref<StudioTempoPreset['mode']>('glide')
const fixedBpm = ref<number | string>(128)
const validSelection = computed(() => !!presetFromForm())

function presetFromForm() {
  return readStudioTempoPreset(
    selection.value === 'glide' ? { mode: 'glide' } : { mode: 'fixed', bpm: Number(fixedBpm.value) }
  )
}

function toggle() {
  open.value = !open.value
  if (!open.value) return
  error.value = false
  const preset = mixtapeStudioTempoPreset.value
  selection.value = preset?.mode ?? 'glide'
  fixedBpm.value =
    preset?.mode === 'fixed'
      ? preset.bpm
      : Math.max(60, Math.min(200, Math.round(Number(props.mix.tracks.value[0]?.bpm) || 128)))
}

async function generate() {
  const preset = presetFromForm()
  if (!preset || busy.value) return
  const mix = props.mix
  const playlistId = mix.mixtapePlaylistId.value
  const before = {
    snapshot: readMixtapeGlobalTempoSnapshot(),
    entries: mix.tracks.value.map((track) => ({
      itemId: track.id,
      startSec: Number(track.startSec) || 0
    }))
  }
  const plan = buildStudioTempoPlan({
    before: before.snapshot,
    tracks: mix.tracks.value,
    sourceDurationOf: mix.resolveTrackSourceDurationSeconds,
    preset
  })
  if (!plan) {
    error.value = true
    return
  }

  async function write(next: typeof before) {
    if (
      busy.value ||
      mix.mixtapePlaylistId.value !== playlistId ||
      next.entries.length !== mix.tracks.value.length
    )
      return false
    busy.value = true
    error.value = false
    const expectedLayout = arrangementLayoutKey(mix.tracks.value)
    try {
      const stored = await window.electron.ipcRenderer.invoke('mixtape:project:get-bpm-envelope', {
        playlistId
      })
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      await window.electron.ipcRenderer.invoke('mixtape:project:save-tempo-edit', {
        playlistId,
        expectedLayout,
        expectedTempo: arrangementTempoKey(stored),
        entries: next.entries,
        ...next.snapshot,
        gridPhaseOffsetSec: next.snapshot.gridPhaseOffsetSec ?? 0,
        studioTempo: next.snapshot.studioTempo ?? null
      })
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      const previous = readMixtapeGlobalTempoSnapshot()
      const fallbackBpm = previous.bpmEnvelope[0]?.bpm ?? 128
      const previousClock = createMixtapeMasterGrid({ points: previous.bpmEnvelope, fallbackBpm })
      const nextClock = createMixtapeMasterGrid({ points: next.snapshot.bpmEnvelope, fallbackBpm })
      const playhead = nextClock.mapBeatsToSec(previousClock.mapSecToBeats(mix.playheadSec.value))
      applyMixtapeGlobalTempoSnapshot({
        playlistId,
        snapshot: { ...next.snapshot, studioTempo: next.snapshot.studioTempo ?? null },
        source: 'persisted'
      })
      const starts = new Map(next.entries.map(({ itemId, startSec }) => [itemId, startSec]))
      mix.tracks.value = applyMixtapeGlobalTempoTargetsToTracks(
        mix.tracks.value.map((track) => ({
          ...track,
          startSec: starts.get(track.id) ?? track.startSec
        })),
        next.snapshot.bpmEnvelope
      )
      mix.refreshMixtapeTrackDerivedUi()
      if (mix.transportPlaying.value || mix.transportDecoding.value)
        void mix.startTransportFrom(playhead)
      return true
    } catch (cause) {
      console.error('[mixtape] could not save the generated tempo line', cause)
      error.value = true
      open.value = true
      return false
    } finally {
      busy.value = false
    }
  }

  if (await write(plan)) {
    props.record(
      () => write(before),
      () => write(plan)
    )
    open.value = false
  }
}
</script>

<template>
  <div class="studio-tempo-generate" @keydown.esc.stop="open = false">
    <button
      type="button"
      :aria-label="t('mixtape.studio.generateTempo')"
      :aria-expanded="open"
      :disabled="disabled"
      @click="toggle"
    >
      {{ t('mixtape.studio.generateTempoShort') }}
    </button>
    <form v-if="open" class="studio-tempo-generate-panel" @submit.prevent="generate">
      <div class="studio-tempo-mode">
        <button type="button" :aria-pressed="selection === 'glide'" @click="selection = 'glide'">
          {{ t('mixtape.studio.tempoGlide') }}
        </button>
        <button type="button" :aria-pressed="selection === 'fixed'" @click="selection = 'fixed'">
          {{ t('mixtape.studio.tempoFixed') }}
        </button>
      </div>
      <label v-if="selection === 'fixed'">
        <input
          v-model="fixedBpm"
          type="number"
          min="60"
          max="200"
          step="0.1"
          :aria-label="t('mixtape.studio.tempoFixed')"
          @keydown.esc.stop="open = false"
          @keydown.stop
        />
        BPM
      </label>
      <button type="submit" :disabled="busy || disabled || !validSelection">
        {{ t('mixtape.studio.generateTempo') }}
      </button>
      <span v-if="error" role="alert">{{ t('mixtape.masterBpmSaveFailed') }}</span>
    </form>
  </div>
</template>

<style scoped>
.studio-tempo-generate {
  position: relative;
  flex: 0 0 auto;
}
.studio-tempo-generate-panel {
  position: absolute;
  z-index: 12;
  bottom: calc(100% + 10px);
  left: 0;
  width: max-content;
  max-width: 230px;
  display: grid;
  gap: 7px;
  padding: 9px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text);
  background: var(--bg-elev);
}
.studio-tempo-mode {
  display: flex;
  gap: 5px;
}
button,
input {
  min-height: 21px;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  color: var(--text);
  background: var(--bg);
  font: inherit;
  font-size: 11px;
}
button:enabled {
  cursor: pointer;
}
button:disabled {
  opacity: 0.55;
}
button[aria-pressed='true'],
button[aria-expanded='true'] {
  background: color-mix(in srgb, var(--studio-amber) 20%, var(--bg-elev));
}
input {
  width: 74px;
}
</style>
