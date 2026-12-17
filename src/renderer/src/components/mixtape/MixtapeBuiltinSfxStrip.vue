<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { roundSampleSec, STUDIO_INPUT_LANE } from '@shared/mixtapeSampleClips'
import { formatTransitionTime } from '@shared/playerTime'
import {
  STUDIO_BUILTIN_SFX_PRESETS,
  resolveBuiltinSfxPlacement,
  synthesizeBuiltinTransitionSfx,
  type BuiltinSfxBarChoice,
  type BuiltinTransitionSfxPreset
} from '../../composables/mixtape/studioBuiltinTransitionSfx'
import {
  sampleClipLength,
  sampleSourceDuration
} from '../../composables/mixtape/timelineSampleClips'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const { mix, ui, studio, disabled } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  studio: ReturnType<typeof useMixtapeStudioUi>
  disabled?: boolean
}>()

const emit = defineEmits<{
  placed: [startSec: number, endSec: number, laneIndex: number]
}>()

const { t } = useI18n()
const selectedBars = ref<BuiltinSfxBarChoice>(4)
const busyId = ref<string>('')
const barChoices: readonly BuiltinSfxBarChoice[] = [2, 4, 8]

function resolveProjectBpmAt(sec: number): number {
  const active = studio.studioTransition.value
  if (active?.bpms?.length) {
    const valid = active.bpms.find((b): b is number => typeof b === 'number' && b > 0)
    if (valid) return valid
  }
  const tracks = mix.laneTracks.value.flat()
  const near =
    tracks.find((row) => {
      const dur = mix.resolveTrackDurationSeconds(row.track)
      return sec >= row.startSec && sec <= row.startSec + dur
    }) ?? tracks[0]
  const bpm = Number(near?.track.bpm ?? near?.track.originalBpm ?? 124)
  return Number.isFinite(bpm) && bpm > 0 ? bpm : 124
}

async function placeBuiltinSfx(preset: BuiltinTransitionSfxPreset, event: MouseEvent) {
  if (
    disabled ||
    busyId.value ||
    ui.sampleClipProps.value.busy ||
    mix.outputRunning.value ||
    studio.inputRecorder.active.value
  ) {
    return
  }

  busyId.value = preset.id
  try {
    const playhead = mix.playheadSec.value
    const bpm = resolveProjectBpmAt(playhead)
    const trackById = new Map(mix.tracks.value.map((track) => [track.id, track]))
    const existingClips = mix.sampleClips.clips.value
      .filter((c) => (c.laneIndex ?? 0) !== STUDIO_INPUT_LANE)
      .map((clip) => {
        const srcTrack = trackById.get(clip.trackId)
        const dur =
          clip.externalSource?.durationSec ??
          (srcTrack ? sampleSourceDuration(srcTrack, mix.resolveTrackDurationSeconds, clip) : 0)
        const len = sampleClipLength(clip, dur)
        return {
          laneIndex: clip.laneIndex ?? 0,
          startSec: clip.startSec,
          endSec: clip.startSec + Math.max(0.05, len)
        }
      })

    const currentLaneCount = Math.max(
      mix.display.sampleLaneCount.value,
      mix.display.requiredSampleLanes.value
    )
    const preferredLane =
      mix.display.importLane.value === STUDIO_INPUT_LANE ? 0 : mix.display.importLane.value
    const firstTrack = mix.laneTracks.value.flat()[0]
    const firstBeatSec =
      firstTrack && Number.isFinite(firstTrack.track.firstBeatMs)
        ? firstTrack.startSec + Number(firstTrack.track.firstBeatMs) / 1000
        : 0

    const placement = resolveBuiltinSfxPlacement({
      anchor: preset.anchor,
      bars: selectedBars.value,
      bpm,
      playheadSec: playhead,
      firstBeatSec,
      activeTransition: studio.studioTransition.value
        ? {
            start: studio.studioTransition.value.start,
            end: studio.studioTransition.value.end
          }
        : null,
      allTransitions: studio.studioRows.value.map((row) => ({ start: row.start, end: row.end })),
      preferredLane,
      currentLaneCount,
      existingClips,
      forcePlayhead: event.shiftKey
    })

    const rendered = synthesizeBuiltinTransitionSfx({
      presetId: preset.id,
      durationSec: placement.durationSec,
      bpm
    })

    const storedPath = (await window.electron.ipcRenderer.invoke('mixtape:store-mashup-part', {
      role: 'source',
      rate: rendered.rate,
      channels: rendered.channels
    })) as string

    if (placement.laneIndex >= currentLaneCount) {
      mix.display.setSampleCount(placement.laneIndex + 1)
    }

    const label = `${t('mixtape.studio.builtinSfx_' + preset.id)} · ${selectedBars.value}B`
    const saved = await ui.saveSampleClip({
      id: crypto.randomUUID(),
      trackId: '',
      kind: 'full',
      externalSource: {
        filePath: storedPath,
        durationSec: rendered.durationSec,
        label
      },
      startSec: roundSampleSec(placement.startSec),
      sourceStartSec: 0,
      sourceEndSec: roundSampleSec(rendered.durationSec),
      laneIndex: placement.laneIndex,
      gainDb: -1.5
    })

    if (saved) {
      emit(
        'placed',
        placement.startSec,
        placement.startSec + rendered.durationSec,
        placement.laneIndex
      )
      ui.showToast(
        t(
          placement.alignedToTransition
            ? 'mixtape.studio.builtinSfxPlacedTransition'
            : 'mixtape.studio.builtinSfxPlacedPlayhead',
          {
            name: t('mixtape.studio.builtinSfx_' + preset.id),
            time: formatTransitionTime(placement.hitSec)
          }
        )
      )
    }
  } catch (error) {
    console.error('[mixtape] builtin transition sfx failed', error)
    ui.showToast(t('mixtape.sampleSaveFailed'))
  } finally {
    busyId.value = ''
  }
}
</script>

<template>
  <div class="builtin-sfx-strip" data-builtin-sfx-strip>
    <span class="builtin-sfx-strip__label">{{ t('mixtape.studio.builtinSfxTitle') }}</span>
    <div class="builtin-sfx-strip__bars" role="group">
      <BubbleBoxTrigger
        v-for="bars in barChoices"
        :key="bars"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="builtin-sfx-strip__bar-btn"
        :class="{ 'is-active': selectedBars === bars }"
        :aria-pressed="selectedBars === bars"
        :title="t('mixtape.studio.builtinSfxBarsHint', { n: bars })"
        @click="selectedBars = bars"
      >
        {{ bars }}B
      </BubbleBoxTrigger>
    </div>
    <div class="builtin-sfx-strip__presets">
      <BubbleBoxTrigger
        v-for="preset in STUDIO_BUILTIN_SFX_PRESETS"
        :key="preset.id"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="builtin-sfx-strip__btn"
        :class="{
          'is-riser': preset.anchor === 'climaxEnd',
          'is-impact': preset.anchor === 'impactStart',
          'is-busy': busyId === preset.id
        }"
        :data-builtin-sfx="preset.id"
        :disabled="disabled || Boolean(busyId)"
        :title="
          t(
            preset.anchor === 'climaxEnd'
              ? 'mixtape.studio.builtinSfxRiserHint'
              : 'mixtape.studio.builtinSfxImpactHint',
            { name: t('mixtape.studio.builtinSfx_' + preset.id), n: selectedBars }
          )
        "
        @click="placeBuiltinSfx(preset, $event)"
      >
        <span class="builtin-sfx-strip__glyph" aria-hidden="true">{{
          preset.anchor === 'climaxEnd' ? '↗' : '↘'
        }}</span>
        <span>{{ t('mixtape.studio.builtinSfx_' + preset.id) }}</span>
      </BubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped>
.builtin-sfx-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  margin-bottom: 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: color-mix(in srgb, var(--bg-elev, var(--bg)) 82%, var(--hover));
}

.builtin-sfx-strip__label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-weak);
  white-space: nowrap;
}

.builtin-sfx-strip__bars {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
}

.builtin-sfx-strip__bar-btn {
  height: 20px;
  padding: 0 6px;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: var(--text-weak);
  font: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.builtin-sfx-strip__bar-btn.is-active {
  background: var(--accent);
  color: var(--accent-text, #fff);
  font-weight: 600;
}

.builtin-sfx-strip__presets {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.builtin-sfx-strip__btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.builtin-sfx-strip__btn.is-riser .builtin-sfx-strip__glyph {
  color: var(--accent);
  font-weight: 700;
}

.builtin-sfx-strip__btn.is-impact .builtin-sfx-strip__glyph {
  color: var(--studio-amber, #d97706);
  font-weight: 700;
}

.builtin-sfx-strip__btn:hover:not(:disabled),
.builtin-sfx-strip__btn:focus-visible {
  background: var(--hover);
  border-color: var(--accent);
  outline: none;
}

.builtin-sfx-strip__btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
