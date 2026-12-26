<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ISongInfo } from 'src/types/globals'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { AudioEditClip } from '@shared/audioEditTimeline'
import { formatPlayerTime } from '@shared/playerTime'
import { sectionJumpShortcuts } from './sectionJumpShortcuts'
import {
  findActiveStructureSection,
  resolveSongStructureTimeline,
  type ResolvedSongStructureTimeline
} from '@shared/songStructureTimeline'

const props = defineProps<{
  song: ISongInfo | null
  timeline?: ResolvedSongStructureTimeline
  showSectionShortcuts?: boolean
  currentSeconds: number
  durationSeconds: number
  audioEditClips?: readonly AudioEditClip[]
  actionHint?: (startSec: number, name: string) => string
}>()

const emit = defineEmits<{
  (event: 'seek-play', seconds: number): void
}>()

const { t } = useI18n()
const resolvedTimeline = computed(
  () =>
    props.timeline ??
    resolveSongStructureTimeline({
      song: props.song,
      durationSeconds: props.durationSeconds,
      audioEditClips: props.audioEditClips
    })
)
const totalSeconds = computed(() => resolvedTimeline.value.durationSec)
const sectionShortcut = computed(() =>
  props.showSectionShortcuts
    ? { title: t('player.previousNextSection'), shortcut: sectionJumpShortcuts.letters }
    : undefined
)

const structureSections = computed(() => {
  const duration = totalSeconds.value
  if (duration <= 0) return []
  return resolvedTimeline.value.sections.map((section) => {
    const { startSec, endSec, name, fillStartSec } = section
    const hasFill = fillStartSec !== null
    const seekHint =
      props.actionHint?.(startSec, name) ??
      t('player.seekToSection', {
        section: name,
        time: formatPlayerTime(startSec)
      })
    return {
      key: section.key,
      kind: section.kind,
      name,
      fillWidth: hasFill ? `${(100 * (endSec - fillStartSec)) / (endSec - startSec)}%` : undefined,
      tooltip: hasFill ? `${seekHint} · Fill ${formatPlayerTime(fillStartSec)}` : seekHint,
      startSec,
      endSec,
      style: {
        left: `${(startSec / duration) * 100}%`,
        width: `${((endSec - startSec) / duration) * 100}%`,
        '--structure-strength': String(Math.max(0.36, Math.min(0.76, section.confidence)))
      }
    }
  })
})

const activeSection = computed(() =>
  findActiveStructureSection(resolvedTimeline.value, props.currentSeconds)
)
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
      :secondary-shortcut="sectionShortcut"
      :aria-label="section.tooltip"
      :aria-current="section.key === activeSection?.key ? 'true' : undefined"
      :class="[
        `player-structure-rail__segment--${section.kind}`,
        { 'player-structure-rail__segment--active': section.key === activeSection?.key }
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
      </span>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
@use '../../../styles/structurePalette' as palette;

.player-structure-rail {
  @include palette.dark;
  position: relative;
  flex: 0 0 8px;
  width: 100%;
  height: 8px;
  overflow: visible;
  border-radius: 0;
  background: color-mix(in srgb, var(--structure-rail-bg, var(--waveform-bg)) 86%, var(--border));
  pointer-events: auto;
}

.player-structure-rail--empty {
  visibility: hidden;
  pointer-events: none;
}

.player-structure-rail__segment {
  --structure-segment-bg: var(--structure-groove);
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
  background: transparent;
  cursor: pointer;
  box-shadow:
    inset 1px 0 0 rgba(255, 255, 255, 0.34),
    inset -1px 0 0 rgba(0, 0, 0, 0.18),
    0 1px 2px rgba(0, 0, 0, 0.2);
}

.player-structure-rail__segment::before {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--structure-segment-bg);
  opacity: max(0.68, var(--structure-strength, 0.72));
  pointer-events: none;
}

.player-structure-rail__segment:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
  z-index: 2;
}

.player-structure-rail__segment--active::before {
  opacity: min(1, calc(var(--structure-strength, 0.68) + 0.28));
}

.player-structure-rail__segment--active {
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

@container (width < 48px) {
  .player-structure-rail__label {
    padding: 0;
    font-size: 6px;
    letter-spacing: -0.25px;
  }
}

@container (width < 68px) {
  .player-structure-rail__segment--breakdown .player-structure-rail__label {
    font-size: 6px;
    letter-spacing: -0.25px;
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
  --structure-segment-bg: var(--structure-intro);
}

.player-structure-rail__segment--body,
.player-structure-rail__segment--groove {
  --structure-segment-bg: var(--structure-groove);
}

.player-structure-rail__segment--bridge,
.player-structure-rail__segment--breakdown {
  --structure-segment-bg: var(--structure-breakdown);
}

.player-structure-rail__segment--build {
  --structure-segment-bg: var(--structure-build);
}

.player-structure-rail__segment--lift,
.player-structure-rail__segment--drop {
  --structure-segment-bg: var(--structure-drop);
}

.player-structure-rail__segment--outro {
  --structure-segment-bg: var(--structure-outro);
}

:global(.theme-light .player-structure-rail) {
  @include palette.light;
}

:global(.theme-light .player-structure-rail__label) {
  color: rgba(12, 18, 28, 0.92);
  text-shadow: 0 1px 1px rgba(255, 255, 255, 0.36);
}
</style>
