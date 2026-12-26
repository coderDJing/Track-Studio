<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  consumePlaybackKey,
  hasWindowPlaybackScope,
  isPlaybackInputTarget
} from '@renderer/composables/usePlaybackHotkeyCapture'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { localPlayerActionsAllowed } from '@renderer/utils/activeSongListContext'
import { t } from '@renderer/utils/translate'
import type { ScreeningUndoEntry } from './useScreeningUndo'

const props = defineProps<{ entry: ScreeningUndoEntry | null }>()
const emit = defineEmits<{ undo: [] }>()
const runtime = useRuntimeStore()
const isMac = computed(() => runtime.setting.platform === 'darwin')
const inBrowser = computed(
  () =>
    runtime.mainWindowBrowseMode === 'browser' &&
    !runtime.miniPlayerSession.open &&
    localPlayerActionsAllowed(runtime.playingData.playingSong)
)
const available = computed(
  () =>
    props.entry &&
    !props.entry.busy &&
    inBrowser.value &&
    !runtime.activeMenuUUID &&
    hasWindowPlaybackScope(runtime)
)
const message = computed(() => {
  if (props.entry?.playlistName)
    return t('tracks.movedToPlaylist', { name: props.entry.playlistName })
  return t(props.entry?.retained ? 'player.screeningRetained' : 'player.screeningRecycled')
})

// 提示自动消失不清除撤销记录。文件操作完成前 token 为空，此时仍可按键请求撤销。
const visible = ref(false)
const hovered = ref(false)
const focused = ref(false)
let lastShownToken = ''
watch(
  [() => props.entry?.token, inBrowser, hovered, focused],
  ([token, browser], _, onCleanup) => {
    if (!token || !browser) {
      visible.value = false
      hovered.value = false
      focused.value = false
      return
    }
    // 下一笔操作失败后仍可撤销上一笔，但不再次显示上一笔的成功提示。
    if (token !== lastShownToken) {
      lastShownToken = token
      visible.value = !props.entry?.busy
    }
    if (!visible.value || hovered.value || focused.value) return
    const timer = setTimeout(() => (visible.value = false), 6000)
    onCleanup(() => clearTimeout(timer))
  },
  { immediate: true }
)

function onKeydown(event: KeyboardEvent) {
  const modifier = isMac.value ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (
    event.code !== 'KeyZ' ||
    !modifier ||
    event.altKey ||
    event.shiftKey ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    !available.value ||
    isPlaybackInputTarget(event.target)
  )
    return
  consumePlaybackKey(event)
  if (!event.repeat) emit('undo')
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div role="status" aria-live="polite" aria-atomic="true">
      <div
        v-if="visible"
        class="screening-undo"
        :class="{ 'screening-undo--above-player': runtime.playingData.playingSong }"
        @mouseenter="hovered = true"
        @mouseleave="hovered = false"
        @focusin="focused = true"
        @focusout="focused = false"
      >
        <span>{{ message }}</span>
        <button
          type="button"
          :disabled="!available"
          :aria-keyshortcuts="isMac ? 'Meta+Z' : 'Control+Z'"
          @click="emit('undo')"
        >
          {{ t('player.screeningUndo') }}
          <kbd>{{ isMac ? 'Cmd+Z' : 'Ctrl+Z' }}</kbd>
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.screening-undo {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: var(--z-popover);
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  width: max-content;
  max-width: min(560px, calc(100vw - 32px));
  padding: 6px 10px 6px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  color: var(--text);
  background: var(--bg-elev);
  box-shadow: var(--drag-ghost-shadow);
  font-size: 13px;
  overflow-wrap: anywhere;

  &--above-player {
    bottom: 76px;
  }

  button {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: 6px;
    padding: 4px 6px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: var(--accent-text);
    font: inherit;
    cursor: pointer;

    &:hover {
      background: var(--vscode-btn-hover);
    }

    &:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    &:disabled {
      opacity: 0.6;
      cursor: default;
    }
  }

  kbd {
    padding: 1px 4px;
    border: 1px solid var(--border-strong);
    border-radius: 3px;
    color: var(--text-weak);
    font: 11px/1.3 var(--font-mono);
  }
}
</style>
