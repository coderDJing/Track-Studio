<script setup lang="ts">
import { computed } from 'vue'
import {
  resolveVideoThemeSpec,
  type MixtapeVideoAspect,
  type MixtapeVideoCoverMode,
  type MixtapeVideoTheme,
  type MixtapeVideoVisualizer
} from '@shared/mixtapeVideoExport'

const props = defineProps<{
  aspect: MixtapeVideoAspect
  visualizer: MixtapeVideoVisualizer
  theme: MixtapeVideoTheme
  watermark: string
  mixTitle: string
  trackTitle?: string
  trackArtist?: string
  nextTrack?: string
  trackCount?: number
  showCountdown?: boolean
  hasCustomCover?: boolean
  customCoverMode?: MixtapeVideoCoverMode
  posterDataUrl?: string
}>()
const emit = defineEmits<{
  cycleVisualizer: []
  cycleAspect: []
  wheelTheme: [event: WheelEvent]
}>()

const spec = computed(() => resolveVideoThemeSpec(props.theme))
const portrait = computed(() => props.aspect === '9:16')
const waveBars = [
  18, 36, 54, 42, 76, 88, 62, 48, 92, 74, 58, 84, 96, 68, 44, 72, 86, 52, 34, 60, 46, 28, 38, 22
]
const spectrumBars = [
  42, 68, 88, 96, 84, 72, 64, 78, 90, 62, 54, 48, 58, 44, 36, 40, 30, 24, 28, 20
]

function onFrameKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key === 'Enter' || event.key === ' ' || (!event.repeat && event.code === 'KeyV')) {
    event.preventDefault()
    emit('cycleVisualizer')
  } else if (!event.repeat && (event.code === 'KeyA' || event.code === 'KeyR')) {
    event.preventDefault()
    emit('cycleAspect')
  } else if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    const forward = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
    emit('wheelTheme', new WheelEvent('wheel', { deltaY: forward ? 100 : -100 }))
  }
}
</script>

<template>
  <div class="video-preview-wrap" data-video-preview>
    <div
      class="video-frame"
      role="button"
      tabindex="0"
      :aria-label="`${mixTitle || 'Mixtape'} · ${aspect} · ${visualizer}`"
      :class="portrait ? 'is-portrait' : 'is-landscape'"
      :style="{
        '--vp-bg': spec.bg,
        '--vp-panel': spec.panelBg,
        '--vp-accent': spec.accent,
        '--vp-accent2': spec.accentSecondary
      }"
      @click="emit('cycleVisualizer')"
      @dblclick.stop="emit('cycleAspect')"
      @wheel.prevent="emit('wheelTheme', $event)"
      @keydown="onFrameKeydown"
    >
      <img
        v-if="posterDataUrl"
        :src="posterDataUrl"
        alt=""
        class="vp-backdrop"
        aria-hidden="true"
      />
      <div class="vp-top-bar" />
      <div class="vp-head">
        <span class="vp-mix">{{ mixTitle || 'Mixtape' }}</span>
        <span v-if="watermark.trim()" class="vp-watermark">{{ watermark.trim() }}</span>
      </div>
      <div class="vp-body">
        <div class="vp-cover" :class="{ 'has-poster': hasCustomCover }" aria-hidden="true">
          <img v-if="posterDataUrl" :src="posterDataUrl" alt="" class="vp-cover-img" />
          <svg v-else viewBox="0 0 32 32">
            <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" stroke-width="1.5" />
            <circle cx="16" cy="16" r="4" fill="currentColor" />
          </svg>
          <span v-if="hasCustomCover" class="vp-poster-tag">{{
            customCoverMode === 'override' ? '★' : '◆'
          }}</span>
        </div>
        <div class="vp-meta">
          <span class="vp-index"
            >TRACK 01 / {{ String(Math.max(1, trackCount ?? 1)).padStart(2, '0') }}</span
          >
          <strong class="vp-title">{{ trackTitle || mixTitle || 'Track 01' }}</strong>
          <span v-if="trackArtist" class="vp-artist">{{ trackArtist }}</span>
        </div>
      </div>
      <div v-if="visualizer !== 'minimal'" class="vp-vis" :data-vis-mode="visualizer">
        <div v-if="visualizer === 'waveform'" class="vp-waves">
          <span
            v-for="(h, i) in waveBars"
            :key="i"
            class="vp-wave-bar"
            :style="{ height: `${h}%` }"
          />
        </div>
        <div v-else class="vp-spectrum">
          <span
            v-for="(h, i) in spectrumBars"
            :key="i"
            class="vp-spec-bar"
            :style="{ height: `${h}%` }"
          />
        </div>
      </div>
      <div
        v-if="nextTrack || showCountdown !== undefined"
        class="vp-next"
        :class="{ 'is-countdown': showCountdown !== false }"
      >
        {{ showCountdown !== false ? 'NEXT IN 15s' : 'NEXT' }} · {{ nextTrack || 'Track 02' }}
      </div>
      <div class="vp-progress-track">
        <div class="vp-progress-fill" />
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.video-preview-wrap {
  display: flex;
  justify-content: center;
  padding: 6px 0 2px;
}
.video-frame {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  overflow: hidden;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--vp-accent) 40%, var(--border));
  background:
    radial-gradient(
      circle at 24% 28%,
      color-mix(in srgb, var(--vp-accent) 22%, transparent),
      transparent 55%
    ),
    radial-gradient(
      circle at 82% 72%,
      color-mix(in srgb, var(--vp-accent2) 18%, transparent),
      transparent 52%
    ),
    var(--vp-bg);
  color: #f8fafc;
  box-sizing: border-box;
  cursor: pointer;
  transition:
    width 0.16s ease,
    height 0.16s ease;
}
.video-frame:focus-visible {
  outline: 1px solid var(--vp-accent);
  outline-offset: 2px;
}
.video-frame.is-landscape {
  width: 240px;
  height: 135px;
  padding: 8px 12px 10px;
}
.video-frame.is-portrait {
  width: 92px;
  height: 152px;
  padding: 7px 7px 9px;
}
.vp-top-bar {
  position: absolute;
  inset: 0 0 auto 0;
  height: 2px;
  background: var(--vp-accent);
  z-index: 2;
}
.vp-backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: blur(13px) brightness(0.45) saturate(1.2);
  transform: scale(1.14);
  pointer-events: none;
  z-index: 0;
}
.vp-head,
.vp-body,
.vp-vis,
.vp-next,
.vp-progress-track {
  position: relative;
  z-index: 1;
}
.vp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 8px;
  color: rgba(226, 232, 240, 0.78);
}
.vp-mix,
.vp-watermark,
.vp-title,
.vp-artist,
.vp-next {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.vp-watermark {
  color: rgba(226, 232, 240, 0.62);
}
.vp-body {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.is-portrait .vp-body {
  flex-direction: column;
  text-align: center;
  gap: 4px;
}
.vp-cover {
  position: relative;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 3px;
  border: 1px solid color-mix(in srgb, var(--vp-accent) 45%, transparent);
  background: color-mix(in srgb, var(--vp-panel) 88%, var(--vp-accent) 12%);
  color: var(--vp-accent);
}
.vp-cover.has-poster {
  border-color: var(--vp-accent);
  background: color-mix(in srgb, var(--vp-panel) 72%, var(--vp-accent) 28%);
}
.vp-poster-tag {
  position: absolute;
  right: 1px;
  bottom: 0;
  font-size: 7px;
  line-height: 1;
  color: #f8fafc;
}
.is-portrait .vp-cover {
  width: 40px;
  height: 40px;
}
.vp-cover svg {
  width: 20px;
  height: 20px;
}
.vp-cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 2px;
}
.vp-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}
.vp-index {
  font-size: 7px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--vp-accent);
}
.vp-title {
  font-size: 10px;
  font-weight: 700;
  line-height: 1.2;
}
.is-portrait .vp-title {
  font-size: 8.5px;
}
.vp-artist {
  font-size: 8px;
  color: rgba(203, 213, 225, 0.85);
}
.vp-vis {
  height: 28px;
  padding: 3px 5px;
  border-radius: 2px;
  border: 1px solid color-mix(in srgb, var(--vp-accent) 30%, transparent);
  background: color-mix(in srgb, var(--vp-panel) 80%, transparent);
  box-sizing: border-box;
}
.is-portrait .vp-vis {
  height: 22px;
  padding: 2px 3px;
}
.vp-waves,
.vp-spectrum {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
  height: 100%;
}
.vp-spectrum {
  align-items: flex-end;
}
.vp-wave-bar {
  flex: 1;
  border-radius: 1px;
  background: linear-gradient(180deg, var(--vp-accent), var(--vp-accent2));
}
.vp-spec-bar {
  flex: 1;
  border-radius: 1px 1px 0 0;
  background: linear-gradient(180deg, var(--vp-accent2), var(--vp-accent));
}
.vp-next {
  font-size: 7px;
  text-align: center;
  color: rgba(148, 163, 184, 0.9);
}
.vp-next.is-countdown {
  color: var(--vp-accent);
  font-weight: 600;
}
.vp-progress-track {
  position: absolute;
  inset: auto 0 0 0;
  height: 3px;
  background: rgba(30, 41, 59, 0.88);
  z-index: 2;
}
.vp-progress-fill {
  width: 38%;
  height: 100%;
  background: var(--vp-accent);
}
</style>
