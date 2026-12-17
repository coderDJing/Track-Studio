<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  MIXTAPE_VIDEO_THEME_IDS,
  MIXTAPE_VIDEO_THEMES,
  type MixtapeVideoAspect,
  type MixtapeVideoCoverMode,
  type MixtapeVideoTheme,
  type MixtapeVideoVisualizer
} from '@shared/mixtapeVideoExport'
import type { MixtapeVideoPreviewMeta } from '@renderer/composables/mixtape/useMixtapeDialogsLayerBindings'
import { stepExportListValue } from '@renderer/composables/mixtape/outputDialogControls'
import { t, tLabel } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import MixtapeVideoPreviewCard from './MixtapeVideoPreviewCard.vue'

const aspect = defineModel<MixtapeVideoAspect>('aspect', { required: true })
const visualizer = defineModel<MixtapeVideoVisualizer>('visualizer', { required: true })
const theme = defineModel<MixtapeVideoTheme>('theme', { required: true })
const watermark = defineModel<string>('watermark', { required: true })
const showCountdown = defineModel<boolean>('showCountdown', { required: true })
const customCoverPath = defineModel<string>('customCoverPath', { required: true })
const customCoverMode = defineModel<MixtapeVideoCoverMode>('customCoverMode', { required: true })

defineProps<{
  mixTitle: string
  videoPreview?: MixtapeVideoPreviewMeta | null
}>()

const posterDataUrl = ref('')
const posterMissing = ref(false)
let previewReqToken = 0

watch(
  customCoverPath,
  async (nextPath) => {
    const token = ++previewReqToken
    const raw = nextPath.trim()
    if (!raw) {
      posterDataUrl.value = ''
      posterMissing.value = false
      return
    }
    try {
      const res = (await window.electron.ipcRenderer.invoke('mixtape:read-video-cover-preview', {
        filePath: raw
      })) as { ok?: boolean; exists?: boolean; dataUrl?: string } | undefined
      if (token !== previewReqToken) return
      posterMissing.value = res?.exists === false
      posterDataUrl.value = res?.exists ? (res.dataUrl ?? '') : ''
    } catch {
      if (token !== previewReqToken) return
      posterDataUrl.value = ''
      posterMissing.value = false
    }
  },
  { immediate: true }
)

const stepByWheel = <T,>(list: readonly T[], current: T, e: WheelEvent) =>
  stepExportListValue(list, current, e.deltaX, e.deltaY)

const onAspectWheel = (event: WheelEvent) => {
  const next = stepByWheel(['16:9', '9:16'] as const, aspect.value, event)
  if (next) aspect.value = next
}

const onVisualizerWheel = (event: WheelEvent) => {
  const next = stepByWheel(['waveform', 'spectrum', 'minimal'] as const, visualizer.value, event)
  if (next) visualizer.value = next
}

const onThemeWheel = (event: WheelEvent) => {
  const next = stepByWheel(MIXTAPE_VIDEO_THEME_IDS, theme.value, event)
  if (next) theme.value = next
}

const onCoverModeWheel = (event: WheelEvent) => {
  const next = stepByWheel(['fallback', 'override'] as const, customCoverMode.value, event)
  if (next) customCoverMode.value = next
}

const cycleVisualizer = () => {
  const list = ['waveform', 'spectrum', 'minimal'] as const
  visualizer.value = list[(list.indexOf(visualizer.value) + 1) % list.length]
}

const onGroupKeydown = (event: KeyboardEvent) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const isLeft = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  const isRight = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  if (!isLeft && !isRight && event.key !== 'Home' && event.key !== 'End') return
  const group = event.currentTarget as HTMLElement | null
  if (!group) return
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault()
  event.stopPropagation()
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (isRight ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
  buttons[nextIdx]?.click()
}

const coverDisplayName = computed(() => {
  const raw = customCoverPath.value.trim()
  if (!raw) return t('mixtape.studio.videoPoster.placeholder')
  const parts = raw.split(/[\\/]/)
  return parts[parts.length - 1] || raw
})

const handlePickCoverImage = async () => {
  const res = (await window.electron.ipcRenderer.invoke('mixtape:pick-video-cover-image')) as {
    ok?: boolean
    filePath?: string
  } | null
  if (res?.ok && res.filePath) {
    customCoverPath.value = res.filePath
  }
}
</script>

<template>
  <MixtapeVideoPreviewCard
    :aspect="aspect"
    :visualizer="visualizer"
    :theme="theme"
    :watermark="watermark"
    :mix-title="mixTitle"
    :track-title="videoPreview?.trackTitle"
    :track-artist="videoPreview?.trackArtist"
    :next-track="videoPreview?.nextTrack"
    :track-count="videoPreview?.trackCount"
    :show-countdown="showCountdown"
    :has-custom-cover="Boolean(customCoverPath.trim()) && !posterMissing"
    :custom-cover-mode="customCoverMode"
    :poster-data-url="posterDataUrl"
    @cycle-visualizer="cycleVisualizer"
    @cycle-aspect="aspect = aspect === '16:9' ? '9:16' : '16:9'"
    @wheel-theme="onThemeWheel"
  />
  <div class="form-row">
    <div class="form-label">{{ tLabel('mixtape.studio.videoAspect.label') }}</div>
    <div class="form-control">
      <div
        class="range-options"
        role="group"
        @wheel.prevent="onAspectWheel"
        @keydown="onGroupKeydown"
      >
        <button
          v-for="ratio in ['16:9', '9:16'] as const"
          :key="ratio"
          type="button"
          :data-video-aspect="ratio"
          :aria-pressed="aspect === ratio"
          @click="aspect = ratio"
          @keydown.enter.stop
        >
          {{ t('mixtape.studio.videoAspect.' + (ratio === '16:9' ? 'landscape' : 'portrait')) }}
        </button>
      </div>
    </div>
  </div>
  <div class="form-row">
    <div class="form-label">{{ tLabel('mixtape.studio.videoVisualizer.label') }}</div>
    <div class="form-control">
      <div
        class="range-options"
        role="group"
        @wheel.prevent="onVisualizerWheel"
        @keydown="onGroupKeydown"
      >
        <button
          v-for="vis in ['waveform', 'spectrum', 'minimal'] as const"
          :key="vis"
          type="button"
          :data-video-visualizer="vis"
          :aria-pressed="visualizer === vis"
          @click="visualizer = vis"
          @keydown.enter.stop
        >
          {{ t('mixtape.studio.videoVisualizer.' + vis) }}
        </button>
      </div>
    </div>
  </div>
  <div class="form-row">
    <div class="form-label">{{ tLabel('mixtape.studio.videoTheme.label') }}</div>
    <div class="form-control">
      <div
        class="range-options"
        role="group"
        @wheel.prevent="onThemeWheel"
        @keydown="onGroupKeydown"
      >
        <button
          v-for="themeId in MIXTAPE_VIDEO_THEME_IDS"
          :key="themeId"
          type="button"
          :data-video-theme="themeId"
          :aria-pressed="theme === themeId"
          @click="theme = themeId"
          @keydown.enter.stop
        >
          <span
            class="theme-swatch"
            :style="{ background: MIXTAPE_VIDEO_THEMES[themeId].accent }"
            aria-hidden="true"
          />
          {{ t('mixtape.studio.videoTheme.' + themeId) }}
        </button>
      </div>
    </div>
  </div>
  <div class="form-row">
    <div class="form-label">{{ tLabel('mixtape.studio.videoPoster.label') }}</div>
    <div class="form-control">
      <div class="poster-picker-row">
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="choose-dir poster-picker-btn"
          :class="{ 'choose-dir--empty': !customCoverPath.trim() }"
          data-video-poster-pick
          :title="customCoverPath.trim() || t('mixtape.studio.videoPoster.pickHint')"
          @click="handlePickCoverImage"
        >
          {{ coverDisplayName }}
        </bubbleBoxTrigger>
        <bubbleBoxTrigger
          v-if="customCoverPath.trim()"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="poster-clear-btn"
          data-video-poster-clear
          :title="t('mixtape.studio.videoPoster.clear')"
          :aria-label="t('mixtape.studio.videoPoster.clear')"
          @click="customCoverPath = ''"
        >
          ×
        </bubbleBoxTrigger>
      </div>
      <small
        v-if="customCoverPath.trim() && posterMissing"
        class="poster-missing-warn"
        data-video-poster-missing
      >
        {{ t('mixtape.studio.videoPoster.missingWarn') }}
      </small>
      <div
        v-else-if="customCoverPath.trim()"
        class="range-options poster-mode-options"
        role="group"
        @wheel.prevent="onCoverModeWheel"
        @keydown="onGroupKeydown"
      >
        <bubbleBoxTrigger
          v-for="mode in ['fallback', 'override'] as const"
          :key="mode"
          tag="button"
          wrapper-tag="span"
          type="button"
          :data-video-poster-mode="mode"
          :aria-pressed="customCoverMode === mode"
          :title="t('mixtape.studio.videoPoster.' + mode + 'Hint')"
          @click="customCoverMode = mode"
          @keydown.enter.stop
        >
          {{ t('mixtape.studio.videoPoster.' + mode) }}
        </bubbleBoxTrigger>
      </div>
    </div>
  </div>
  <div class="form-row">
    <div class="form-label">{{ tLabel('mixtape.studio.videoWatermark.label') }}</div>
    <div class="form-control">
      <input
        v-model="watermark"
        class="text-input"
        type="text"
        maxlength="60"
        data-video-watermark
        :placeholder="t('mixtape.studio.videoWatermark.placeholder')"
        @keydown.stop
      />
    </div>
  </div>
  <div class="limit-option">
    <bubbleBoxTrigger tag="span" :title="t('mixtape.studio.videoCountdownHint')">
      <singleCheckbox v-model="showCountdown" size="compact" data-video-countdown>
        {{ t('mixtape.studio.videoCountdown') }}
      </singleCheckbox>
    </bubbleBoxTrigger>
  </div>
  <div class="limit-option">
    <small class="tail-hint" data-export-video-hint>{{
      t('mixtape.studio.videoExportHint')
    }}</small>
  </div>
</template>

<style lang="scss" scoped>
.form-row {
  display: flex;
  gap: 12px;
  align-items: center;
}
.form-label {
  width: 100px;
  flex: 0 0 100px;
  text-align: right;
  font-size: 14px;
  color: var(--text);
}
.form-control {
  flex: 1 1 auto;
  min-width: 0;
}
.range-options {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}
.range-options :deep(button),
.range-options button {
  flex: 1 0 auto;
  padding: 5px;
  color: var(--text);
  font: inherit;
  font-size: 12px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
  cursor: pointer;
}
.range-options :deep(button:hover),
.range-options button:hover {
  background: var(--hover);
}
.range-options :deep(button[aria-pressed='true']),
.range-options button[aria-pressed='true'] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
}
.range-options :deep(span) {
  display: flex;
  flex: 1 0 auto;
}
.poster-picker-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.poster-picker-row :deep(> span:first-child) {
  flex: 1 1 auto;
  min-width: 0;
}
.poster-mode-options {
  margin-top: 6px;
}
.choose-dir,
.text-input {
  width: 100%;
  height: 30px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg-elev);
  color: var(--text);
  font-size: 14px;
}
.choose-dir {
  display: block;
  padding: 0 10px;
  line-height: 28px;
  text-align: left;
  font-family: inherit;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background-color: var(--hover);
    border-color: var(--accent);
    outline: none;
  }
}
.choose-dir--empty {
  color: var(--text-secondary);
}
.poster-clear-btn {
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.poster-clear-btn:hover {
  background: var(--hover);
  color: var(--text);
  border-color: var(--accent);
}
.text-input {
  padding: 0 10px;
  outline: none;

  &:focus {
    border-color: var(--accent);
  }
}
.limit-option {
  margin-inline-start: 112px;
  color: var(--text-secondary);
  font-size: 12px;
}
.limit-option :deep(.text) {
  color: inherit;
}
.tail-hint {
  display: block;
  margin-top: 4px;
  color: var(--text-secondary);
}
.poster-missing-warn {
  display: block;
  margin-top: 5px;
  font-size: 12px;
  color: var(--studio-amber, #f59e0b);
}
.theme-swatch {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 4px;
  border-radius: 50%;
  vertical-align: middle;
}
</style>
