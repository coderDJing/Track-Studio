<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch, watchEffect, useTemplateRef } from 'vue'
import type { UsbCleanupItem } from '@shared/pioneerUsbCleanup'
import { useRuntimeStore } from '@renderer/stores/runtime'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { resolveWaveformTimelineTickThemeVariant } from '@renderer/components/waveformTimelineTicks'
import {
  drawSongListCompactVisualWaveform,
  drawSongListPioneerPreviewWaveform
} from '@renderer/workers/songListWaveformPreview.shared'
import { t } from '@renderer/utils/translate'
import {
  cleanupPlayhead,
  cleanupSource,
  subscribeCleanupWaveform,
  type CleanupDrive,
  type CleanupWaveform
} from './usbCleanupMedia'

const props = defineProps<{
  drive: CleanupDrive
  runId: string
  track: UsbCleanupItem
  disabled?: boolean
}>()
const emit = defineEmits<{ seek: [percent: number] }>()
const runtime = useRuntimeStore()
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const waveform = shallowRef<CleanupWaveform | null>(null)
const unavailable = ref(false)
const visible = ref(false)
const position = computed(() => {
  const marker = cleanupPlayhead.value
  return marker && marker.id === props.track.id && marker.runId === props.runId
    ? marker.percent
    : null
})

const draw = () => {
  const el = canvas.value
  if (!el || !visible.value) return
  const ctx = el.getContext('2d')
  const { clientWidth: width, clientHeight: height } = el
  if (!ctx || !width || !height) return
  const ratio = window.devicePixelRatio || 1
  const w = Math.max(1, Math.round(width * ratio))
  const h = Math.max(1, Math.round(height * ratio))
  if (el.width !== w || el.height !== h) {
    el.width = w
    el.height = h
  }
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const data = waveform.value
  if (!data) return
  const themeVariant = resolveWaveformTimelineTickThemeVariant(runtime.setting.themeMode)
  const progressColor = getComputedStyle(el).getPropertyValue('--accent').trim()
  if ('columns' in data) {
    drawSongListPioneerPreviewWaveform(ctx, width, height, data, 0, progressColor, themeVariant)
  } else {
    drawSongListCompactVisualWaveform(ctx, width, height, data, {
      listPreview: true,
      isHalf: runtime.setting.waveformMode !== 'full',
      playedPercent: 0,
      progressColor,
      themeVariant
    })
  }
}
watchEffect(draw, { flush: 'post' })
onMounted(() => {
  watch(
    canvas,
    (el, _, cleanup) => {
      if (!el) return
      const visibility = new IntersectionObserver(([entry]) => {
        visible.value = entry.isIntersecting
      })
      const size = new ResizeObserver(draw)
      const theme = window.matchMedia('(prefers-color-scheme: dark)')
      theme.addEventListener('change', draw)
      visibility.observe(el)
      size.observe(el)
      cleanup(() => {
        theme.removeEventListener('change', draw)
        visibility.disconnect()
        size.disconnect()
      })
    },
    { immediate: true }
  )
})
watchEffect((cleanup) => {
  waveform.value = null
  unavailable.value = false
  if (!visible.value || props.disabled || !props.runId) return
  const request = { ...cleanupSource(props.drive, props.runId), id: props.track.id }
  cleanup(
    subscribeCleanupWaveform(request, (data) => {
      waveform.value = data
      unavailable.value = !data
    })
  )
})

function seek(event: MouseEvent) {
  if (props.disabled || event.detail > 1) return
  const rect = canvas.value?.getBoundingClientRect()
  if (!rect?.width) return
  const percent =
    event.detail === 0 ? (position.value ?? 0) : (event.clientX - rect.left) / rect.width
  emit('seek', Math.min(1, Math.max(0, percent)))
}
</script>

<template>
  <BubbleBoxTrigger
    :title="t(unavailable ? 'usbCleanupMedia.noWaveform' : 'usbCleanupMedia.seek')"
    class="usb-wave"
    @dblclick.stop
    @click.stop
  >
    <button
      type="button"
      :disabled="disabled"
      :aria-label="t('usbCleanupMedia.seek')"
      @click="seek"
    >
      <canvas ref="canvas" />
      <span v-if="unavailable" class="missing">{{ t('usbCleanupMedia.unavailable') }}</span>
      <i v-if="position !== null" :style="{ left: position * 100 + '%' }" />
    </button>
  </BubbleBoxTrigger>
</template>

<style scoped lang="scss">
.usb-wave,
.usb-wave button,
canvas {
  display: block;
  min-width: 0;
  width: 100%;
  height: 100%;
}
.usb-wave button {
  position: relative;
  overflow: hidden;
  padding: 0;
  border: none;
  background: var(--waveform-bg);
  border-radius: 2px;
  cursor: crosshair;
  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
  &:disabled {
    cursor: default;
  }
}
.missing {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 11px;
  color: var(--text-weak);
}
i {
  position: absolute;
  inset-block: 0;
  width: 2px;
  background: var(--accent);
  pointer-events: none;
}
</style>
