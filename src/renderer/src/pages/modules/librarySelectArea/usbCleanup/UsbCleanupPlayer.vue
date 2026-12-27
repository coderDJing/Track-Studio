<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { UsbCleanupItem } from '@shared/pioneerUsbCleanup'
import { formatPlayerTime } from '@shared/playerTime'
import playIcon from '@renderer/assets/play.svg?asset'
import pauseIcon from '@renderer/assets/pause.svg?asset'
import nextIcon from '@renderer/assets/nextSong.svg?asset'
import previousIcon from '@renderer/assets/previousSong.svg?asset'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import WindowVolumeDial from '@renderer/components/WindowVolumeDial.vue'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import {
  MAIN_WINDOW_VOLUME_STORAGE_KEY,
  MAIN_WINDOW_VOLUME_CHANGED_EVENT,
  MAIN_WINDOW_VOLUME_SET_EVENT,
  readWindowVolume,
  writeWindowVolume
} from '@renderer/utils/windowVolume'
import { itemName } from './usbCleanupRows'
import {
  cleanupSource,
  cleanupAudioPath,
  cleanupPlayhead,
  subscribeCleanupWaveform,
  type CleanupDrive
} from './usbCleanupMedia'

const props = defineProps<{
  track: UsbCleanupItem | null
  drive: CleanupDrive
  runId: string
  hasPrevious: boolean
  hasNext: boolean
  disabled?: boolean
  /** Compatibility scans do not own a cleanup scan's duration probe. */
  skipDurationProbe?: boolean
  hideSkipButtons?: boolean
}>()
const emit = defineEmits<{ previous: []; next: [] }>()
const playing = ref(false)
const failed = ref(false)
const progress = ref(0)
const draft = ref<number | null>(null)
const volume = ref(readWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY))
const filePath = computed(() => props.track && cleanupAudioPath(props.drive, props.track))
const source = computed(() => 'usb-cleanup:' + props.runId)
const title = computed(() =>
  props.track ? itemName(props.track) : t('usbCleanupMedia.chooseTrack')
)
const duration = ref(0)
const position = computed(() => draft.value ?? progress.value)

const controls = computed(() => [
  {
    name: 'previous',
    label: t('player.previous'),
    icon: previousIcon,
    blocked: !props.hasPrevious,
    run: () => emit('previous')
  },
  {
    name: 'toggle',
    label: t(playing.value ? 'player.pause' : 'player.play'),
    icon: playing.value ? pauseIcon : playIcon,
    blocked: !props.track,
    run: toggle
  },
  {
    name: 'next',
    label: t('player.next'),
    icon: nextIcon,
    blocked: !props.hasNext,
    run: () => emit('next')
  }
])
const visibleControls = computed(() =>
  props.hideSkipButtons ? controls.value.filter((item) => item.name === 'toggle') : controls.value
)

function setVolume(value: number) {
  volume.value = writeWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY, value)
  emitter.emit(MAIN_WINDOW_VOLUME_SET_EVENT, volume.value)
}
function volumeChanged(value: number) {
  volume.value = value
}

function update(percent: number) {
  progress.value = Math.min(1, Math.max(0, percent))
  if (props.track)
    cleanupPlayhead.value = { runId: props.runId, id: props.track.id, percent: progress.value }
}

function play(percent = 0) {
  if (!filePath.value || props.disabled || !props.runId) return
  draft.value = null
  failed.value = false
  update(percent >= 1 ? 0 : percent)
  emitter.emit('waveform-preview:play', {
    filePath: filePath.value,
    startPercent: progress.value,
    sourceSongListUUID: source.value
  })
}

function stop() {
  if (playing.value) emitter.emit('waveform-preview:stop', { reason: 'explicit' })
  playing.value = false
  progress.value = 0
  draft.value = null
  cleanupPlayhead.value = null
}

function toggle() {
  if (playing.value) {
    // The shared preview transport releases its file handle on pause. Resume at the saved offset.
    emitter.emit('waveform-preview:stop', { reason: 'cancel' })
  } else play(progress.value)
}
function seekInput(event: Event) {
  draft.value = (event.target as HTMLInputElement).valueAsNumber
}
function seekEnd(event: Event) {
  const percent = (event.target as HTMLInputElement).valueAsNumber
  draft.value = null
  if (playing.value) play(percent)
  else update(percent)
}

type PreviewIdentity = { filePath: string; sourceSongListUUID?: string }
const owns = (event: PreviewIdentity) =>
  event.sourceSongListUUID === source.value && sameRendererFilePath(event.filePath, filePath.value)
function onState(event: PreviewIdentity & { active: boolean; reason?: string }) {
  if (!owns(event)) {
    if (event.active) playing.value = false
    return
  }
  playing.value = event.active
  failed.value = event.reason === 'error'
  if (event.reason === 'auto-finish') update(0)
}
function onProgress(event: PreviewIdentity & { percent: number }) {
  if (playing.value && owns(event)) update(event.percent)
}

emitter.on('waveform-preview:state', onState)
emitter.on('waveform-preview:progress', onProgress)
emitter.on(MAIN_WINDOW_VOLUME_CHANGED_EVENT, volumeChanged)
watch(
  [filePath, source, () => props.disabled, () => props.track?.id],
  (_, __, cleanup) => {
    stop()
    failed.value = false
    duration.value = props.track?.durationSec ?? 0
    if (
      !props.skipDurationProbe &&
      !duration.value &&
      props.track &&
      !props.disabled &&
      props.runId
    ) {
      cleanup(
        subscribeCleanupWaveform(
          { ...cleanupSource(props.drive, props.runId), id: props.track.id },
          (data) => {
            if (data && 'duration' in data) duration.value = data.duration
          },
          true
        )
      )
    }
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  stop()
  emitter.off('waveform-preview:state', onState)
  emitter.off('waveform-preview:progress', onProgress)
  emitter.off(MAIN_WINDOW_VOLUME_CHANGED_EVENT, volumeChanged)
})
defineExpose({ play, toggle, stop })
</script>

<template>
  <section class="cleanup-player">
    <BubbleBoxTrigger
      v-for="action in visibleControls"
      :key="action.name"
      tag="button"
      wrapper-tag="span"
      type="button"
      :disabled="disabled || action.blocked"
      :title="action.label"
      :aria-label="action.label"
      class="transport"
      @click="action.run"
    >
      <i :style="{ maskImage: 'url(' + JSON.stringify(action.icon) + ')' }" aria-hidden="true" />
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      class="track-name"
      :class="{ failed }"
      :title="track?.path || title"
      :only-when-overflow="!track"
    >
      {{ failed ? t('usbCleanupMedia.playFailed') : title }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger class="seek" :title="t('player.seekPercent')">
      <input
        type="range"
        min="0"
        max="1"
        step="0.001"
        :aria-label="t('player.seekPercent')"
        :value="position"
        :disabled="disabled || !track"
        @input="seekInput"
        @change="seekEnd"
        @pointercancel="draft = null"
        @blur="draft = null"
      />
    </BubbleBoxTrigger>
    <span class="clock">{{
      duration
        ? formatPlayerTime(position * duration) + ' / ' + formatPlayerTime(duration)
        : Math.round(position * 100) + '%'
    }}</span>
    <WindowVolumeDial
      :model-value="volume"
      :size="24"
      :label="t('player.volumeControl')"
      @update:model-value="setVolume"
    />
  </section>
</template>

<style scoped lang="scss">
.cleanup-player {
  flex: none;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 10px;
  color: var(--text);
  border-top: 1px solid var(--border);
}
.transport {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  background: transparent;
  color: inherit;
  border: none;
  padding: 0;
  border-radius: 3px;
  &:disabled {
    opacity: 0.4;
  }
  &:hover:not(:disabled) {
    cursor: pointer;
    background: var(--hover);
  }
  &:focus-visible {
    outline: 1px solid var(--accent);
  }
}
.transport i {
  display: block;
  width: 14px;
  height: 14px;
  mask-size: contain;
  mask-position: center;
  mask-repeat: no-repeat;
  background: currentColor;
}
.track-name {
  min-width: 0;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-inline: 4px;
  &.failed {
    color: var(--vscode-errorForeground, var(--text));
  }
}
.seek {
  flex: 1.2;
  min-width: 62px;
  display: flex;
}
.seek input {
  width: 100%;
  min-width: 0;
  margin: 0;
  accent-color: var(--accent);
}
.clock {
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--text-weak);
  margin-inline: 5px;
  white-space: nowrap;
}
</style>
