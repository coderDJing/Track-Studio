<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ISongInfo } from 'src/types/globals'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import {
  buildAudioEditPlaybackSequence,
  roundAudioEditSec,
  type AudioEditClip
} from '@shared/audioEditTimeline'
import { PLAYBACK_RANGE_SECTION_LABELS } from '@shared/playbackRange'
import { formatPlayerTime } from '@shared/playerTime'
import { projectRekordboxPhrase } from '@shared/rekordboxPhrase'
import { productSectionKind } from '@shared/songStructureEngine/sectionNames'
import { resolveUsableSongStructure } from '@shared/songStructure'

const props = defineProps<{
  song: ISongInfo | null
  currentSeconds: number
  durationSeconds: number
  audioEditClips?: readonly AudioEditClip[]
}>()

const emit = defineEmits<{
  (event: 'seek-play', seconds: number): void
}>()

const { t } = useI18n()
const structure = computed(() => {
  const song = props.song
  const native = song?.externalSourceKind === 'usb' ? song.rekordboxPhrase : undefined
  if (native) {
    // A native grid edit moves the same PSSI beat positions on the playback timeline.
    const timeline = song?.rekordboxGridEntries?.length
      ? projectRekordboxPhrase(native.sections, song.rekordboxGridEntries)
      : native
    if (timeline)
      return {
        durationSec: timeline.durationSec,
        sections: timeline.sections.map((s) => ({
          ...s,
          kind: productSectionKind(s.kind),
          confidence: 0.76
        }))
      }
  }
  const local = resolveUsableSongStructure(song)
  if (!local) return undefined
  return {
    durationSec: local.durationSec,
    sections: local.sections.map((s) => ({
      startSec: s.startSec,
      endSec: s.endSec,
      kind: s.kind,
      variant: 'variant' in s ? s.variant : 0,
      fillStartSec:
        'fill' in s &&
        s.fill &&
        s.fillStartSec !== null &&
        s.fillStartSec >= s.startSec &&
        s.fillStartSec < s.endSec
          ? s.fillStartSec
          : null,
      confidence: 'confidence' in s ? s.confidence : 0.76
    }))
  }
})
const totalSeconds = computed(() =>
  Number.isFinite(props.durationSeconds) && props.durationSeconds > 0
    ? props.durationSeconds
    : (structure.value?.durationSec ?? 0)
)

const timelineSections = computed(() => {
  const sections = structure.value?.sections ?? []
  if (!props.audioEditClips?.length) return sections
  const { segments } = buildAudioEditPlaybackSequence(props.audioEditClips)
  return segments.flatMap((segment) =>
    sections.flatMap((section) => {
      const startSec = Math.max(section.startSec, segment.sourceStartSec)
      const endSec = Math.min(section.endSec, segment.sourceEndSec)
      if (endSec <= startSec) return []
      return [
        {
          ...section,
          fillStartSec:
            section.fillStartSec !== null && section.fillStartSec < endSec
              ? roundAudioEditSec(
                  segment.planStartSec +
                    Math.max(startSec, section.fillStartSec) -
                    segment.sourceStartSec
                )
              : null,
          startSec: roundAudioEditSec(segment.planStartSec + startSec - segment.sourceStartSec),
          endSec: roundAudioEditSec(segment.planStartSec + endSec - segment.sourceStartSec)
        }
      ]
    })
  )
})

const structureSections = computed(() => {
  const duration = totalSeconds.value
  if (duration <= 0) return []
  return timelineSections.value.flatMap((section, index) => {
    const startSec = section.startSec
    const endSec = Math.min(duration, section.endSec)
    if (endSec <= startSec) return []
    const name = PLAYBACK_RANGE_SECTION_LABELS[section.kind]
    const fillStart = section.fillStartSec
    const hasFill = fillStart !== null && fillStart >= startSec && fillStart < endSec
    const seekHint = t('player.seekToSection', {
      section: section.variant ? `${name} ${section.variant}` : name,
      time: formatPlayerTime(startSec)
    })
    return [
      {
        key: `${section.kind}-${startSec}-${index}`,
        kind: section.kind,
        name,
        variant: section.variant,
        fillWidth: hasFill ? `${(100 * (endSec - fillStart)) / (endSec - startSec)}%` : undefined,
        tooltip: hasFill ? `${seekHint} · Fill ${formatPlayerTime(fillStart)}` : seekHint,
        startSec,
        endSec,
        style: {
          left: `${(startSec / duration) * 100}%`,
          width: `${((endSec - startSec) / duration) * 100}%`,
          '--structure-strength': String(Math.max(0.36, Math.min(0.76, section.confidence)))
        }
      }
    ]
  })
})

const activeSection = computed(() => {
  const position = props.currentSeconds
  return structureSections.value.find(
    (section) =>
      position >= section.startSec &&
      (position < section.endSec ||
        (position === totalSeconds.value && position === section.endSec))
  )
})
</script>

<template>
  <div
    class="player-structure-rail"
    :class="{ 'player-structure-rail--empty': !structureSections.length }"
  >
    <bubbleBoxTrigger
      v-for="section in structureSections"
      :key="section.key"
      tag="button"
      type="button"
      class="player-structure-rail__segment"
      :title="section.tooltip"
      :aria-label="section.tooltip"
      :aria-current="section === activeSection ? 'true' : undefined"
      :class="[
        `player-structure-rail__segment--${section.kind}`,
        { 'player-structure-rail__segment--active': section === activeSection }
      ]"
      :style="section.style"
      @click.stop="emit('seek-play', section.startSec)"
    >
      <span
        v-if="section.fillWidth"
        class="player-structure-rail__fill"
        :style="{ width: section.fillWidth }"
        aria-hidden="true"
      ></span>
      <span class="player-structure-rail__label">
        {{ section.name }}
        <span v-if="section.variant" class="player-structure-rail__variant">
          {{ ` ${section.variant}` }}
        </span>
      </span>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.player-structure-rail {
  --structure-fill: rgba(255, 255, 255, 0.8);
  --structure-intro: rgba(125, 211, 252, 0.74);
  --structure-groove: rgba(52, 211, 153, 0.72);
  --structure-breakdown: rgba(196, 181, 253, 0.74);
  --structure-build: rgba(251, 191, 36, 0.76);
  --structure-drop: rgba(248, 113, 113, 0.78);
  --structure-outro: rgba(148, 163, 184, 0.68);
  position: relative;
  flex: 0 0 8px;
  width: 100%;
  height: 8px;
  overflow: hidden;
  border-radius: 0;
  background: color-mix(in srgb, var(--structure-rail-bg, var(--waveform-bg)) 86%, var(--border));
  pointer-events: auto;
}

.player-structure-rail--empty {
  visibility: hidden;
  pointer-events: none;
}

.player-structure-rail__segment {
  position: absolute;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 8px;
  min-width: 0;
  container-type: inline-size;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  padding: 0;
  appearance: none;
  opacity: var(--structure-strength, 0.62);
  background: var(--structure-groove);
  cursor: pointer;
  box-shadow:
    inset 1px 0 0 rgba(255, 255, 255, 0.34),
    inset -1px 0 0 rgba(0, 0, 0, 0.18),
    0 1px 2px rgba(0, 0, 0, 0.2);
}

.player-structure-rail__segment:focus-visible {
  outline: none;
  box-shadow:
    inset 0 0 0 1px rgba(255, 255, 255, 0.72),
    0 0 0 1px rgba(0, 0, 0, 0.34);
}

.player-structure-rail__segment--active {
  opacity: min(1, calc(var(--structure-strength, 0.62) + 0.24));
  box-shadow:
    inset 0 0 0 1px rgba(255, 255, 255, 0.44),
    0 0 0 1px rgba(255, 255, 255, 0.16),
    0 1px 4px rgba(0, 0, 0, 0.32);
}

.player-structure-rail__label {
  position: relative;
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  padding: 0 1px;
  color: rgba(12, 18, 28, 0.9);
  font-size: 7px;
  font-weight: 800;
  line-height: 8px;
  text-align: center;
  text-overflow: clip;
  text-shadow: 0 1px 1px rgba(255, 255, 255, 0.26);
  white-space: nowrap;
  pointer-events: none;
}

@container (width < 36px) {
  .player-structure-rail__label {
    visibility: hidden;
  }
}

@container (width < 44px) {
  .player-structure-rail__variant {
    display: none;
  }
}

@container (width < 56px) {
  .player-structure-rail__segment--breakdown .player-structure-rail__label {
    visibility: hidden;
  }
}

.player-structure-rail__fill {
  box-sizing: border-box;
  position: absolute;
  inset: 0 0 0 auto;
  border-inline-start: 1px solid var(--structure-fill);
  background: repeating-linear-gradient(135deg, transparent 0 2px, var(--structure-fill) 2px 3px);
  pointer-events: none;
}
.player-structure-rail__segment--intro {
  background: var(--structure-intro);
}

.player-structure-rail__segment--body,
.player-structure-rail__segment--groove {
  background: var(--structure-groove);
}

.player-structure-rail__segment--bridge,
.player-structure-rail__segment--breakdown {
  background: var(--structure-breakdown);
}

.player-structure-rail__segment--build {
  background: var(--structure-build);
}

.player-structure-rail__segment--lift,
.player-structure-rail__segment--drop {
  background: var(--structure-drop);
}

.player-structure-rail__segment--outro {
  background: var(--structure-outro);
}

:global(.theme-light .player-structure-rail) {
  --structure-fill: rgba(18, 22, 30, 0.74);
  --structure-intro: rgba(2, 132, 199, 0.58);
  --structure-groove: rgba(5, 150, 105, 0.58);
  --structure-breakdown: rgba(124, 58, 237, 0.56);
  --structure-build: rgba(217, 119, 6, 0.6);
  --structure-drop: rgba(220, 38, 38, 0.62);
  --structure-outro: rgba(71, 85, 105, 0.54);
}

:global(.theme-light .player-structure-rail__label) {
  color: rgba(255, 255, 255, 0.96);
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.24);
}
</style>
