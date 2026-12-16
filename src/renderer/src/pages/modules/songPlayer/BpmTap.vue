<script setup lang="ts">
import { computed, onUnmounted, ref, watch, useTemplateRef } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import {
  canTapBrowserPlayerRightTrackInfo,
  normalizeBrowserPlayerRightTrackInfo
} from '@shared/browserPlayerRightTrackInfo'
import { formatBrowserPlayerRightTrackInfoText } from '@renderer/utils/browserPlayerRightTrackInfoDisplay'
import { resolveSongListKeyDisplayStyle } from '@renderer/utils/songListFieldDisplay'

const props = defineProps<{
  song?: ISongInfo | null
  waveformShow: boolean
}>()

const isManual = ref(false)
const isTapActive = ref(false)
const manualBpm = ref<number | null>(null)
const tapTimestamps = ref<number[]>([])
let tapActiveTimer: ReturnType<typeof setTimeout> | null = null

const clearTapActiveTimer = () => {
  if (tapActiveTimer) {
    clearTimeout(tapActiveTimer)
    tapActiveTimer = null
  }
}

const tapButtonRef = useTemplateRef<HTMLButtonElement>('tapButtonRef')
const valueDomRef = useTemplateRef<HTMLSpanElement>('valueDomRef')
const runtime = useRuntimeStore()

const selectedField = computed(() =>
  normalizeBrowserPlayerRightTrackInfo(runtime.setting.browserPlayerRightTrackInfo)
)

const canTap = computed(() => canTapBrowserPlayerRightTrackInfo(selectedField.value))

const fieldDisplayOptions = computed(() => ({
  keyDisplayStyle: resolveSongListKeyDisplayStyle(runtime.setting.keyDisplayStyle),
  isDesktopRekordboxSong: props.song?.externalSourceKind === 'desktop'
}))

const fieldText = computed(() =>
  formatBrowserPlayerRightTrackInfoText(props.song, selectedField.value, fieldDisplayOptions.value)
)

const displayValue = computed<string>(() => {
  if (!isManual.value || manualBpm.value === null || !canTap.value) {
    return fieldText.value.displayText
  }
  const tappedBpm = formatBpmDisplay(manualBpm.value, '') || '-'
  if (selectedField.value === 'bpm') {
    return tappedBpm
  }
  const keyText = formatBrowserPlayerRightTrackInfoText(
    props.song,
    'key',
    fieldDisplayOptions.value
  ).displayText
  return `${tappedBpm} · ${keyText}`
})

const bubbleTitle = computed(() => {
  if (isManual.value && manualBpm.value !== null && canTap.value) {
    return displayValue.value
  }
  return fieldText.value.titleText || displayValue.value
})

watch(
  () => [
    props.song?.filePath,
    props.song?.bpm,
    props.song?.beatGridMap,
    props.song?.key,
    selectedField.value
  ],
  () => {
    resetManual()
  }
)

const handleLeftClick = () => {
  if (!canTap.value) return
  isTapActive.value = true
  clearTapActiveTimer()
  tapActiveTimer = setTimeout(() => {
    tapActiveTimer = null
    isTapActive.value = false
  }, 2000)
  const now = Date.now()

  const last = tapTimestamps.value[tapTimestamps.value.length - 1]
  if (last && now - last > 2000) {
    tapTimestamps.value = []
  }

  tapTimestamps.value.push(now)

  if (tapTimestamps.value.length > 8) {
    tapTimestamps.value = tapTimestamps.value.slice(-8)
  }

  if (tapTimestamps.value.length >= 2) {
    const deltas: number[] = []
    for (let i = 1; i < tapTimestamps.value.length; i++) {
      const delta = tapTimestamps.value[i] - tapTimestamps.value[i - 1]
      if (delta > 50 && delta < 2000) {
        deltas.push(delta)
      }
    }

    if (deltas.length > 0) {
      const avgMs = deltas.reduce((a, b) => a + b, 0) / deltas.length
      const bpm = 60000 / avgMs
      manualBpm.value = Math.max(1, Math.min(999, Number(bpm.toFixed(6))))
      isManual.value = true
    }
  }
}

const handleRightClick = (e: MouseEvent) => {
  if (!canTap.value) return
  e.preventDefault()
  resetManual()
}

const handleKeydown = (e: KeyboardEvent) => {
  if (!canTap.value || e.isComposing || e.keyCode === 229) return
  if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Escape') {
    if (!isManual.value) return
    e.preventDefault()
    e.stopPropagation()
    resetManual()
    return
  }
  if (e.key === 'Enter' || e.key === ' ') {
    if (e.repeat) return
    e.preventDefault()
    e.stopPropagation()
    handleLeftClick()
  }
}

const resetManual = () => {
  clearTapActiveTimer()
  isManual.value = false
  isTapActive.value = false
  manualBpm.value = null
  tapTimestamps.value = []
}

onUnmounted(() => {
  clearTapActiveTimer()
})
</script>

<template>
  <button
    v-if="canTap"
    v-show="waveformShow"
    ref="tapButtonRef"
    type="button"
    class="unselectable bpm-tap is-tappable"
    :class="{ 'is-manual': isManual }"
    :aria-label="`${bubbleTitle} ${t('player.tapBeat')}`.trim()"
    @click.left="handleLeftClick"
    @contextmenu="handleRightClick"
    @keydown="handleKeydown"
  >
    <span ref="valueDomRef" class="bpm-tap__value">{{ displayValue }}</span>
  </button>
  <div v-else v-show="waveformShow" class="unselectable bpm-tap">
    <span ref="valueDomRef" class="bpm-tap__value">{{ displayValue }}</span>
  </div>
  <bubbleBox
    v-if="!isTapActive"
    :dom="(canTap ? tapButtonRef : valueDomRef) || undefined"
    :title="bubbleTitle"
    :shortcut="canTap ? t('player.tapBeat') : ''"
    :max-width="250"
    :interactive="false"
    :only-when-overflow="!canTap"
  />
</template>

<style scoped>
.bpm-tap {
  flex: 0 0 112px;
  width: 112px;
  min-width: 112px;
  max-width: 112px;
  box-sizing: border-box;
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: left;
  display: flex;
  align-items: center;
  font-size: 16px;
  font-weight: bold;
  border-radius: 4px;
}

.bpm-tap.is-tappable {
  cursor: pointer;
}

.bpm-tap:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.bpm-tap.is-manual {
  color: var(--accent);
}

.bpm-tap__value {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: 0 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
}
</style>
