<script setup lang="ts">
import { computed, onMounted, onUnmounted, useTemplateRef } from 'vue'
import { t } from '@renderer/utils/translate'
import type { MiniPlayerOverlayMenuAction } from '@shared/miniPlayerWindow'

const props = defineProps<{
  isAudition?: boolean
  isReadOnly: boolean
  canDeleteLocalDownload?: boolean
  canDeleteAllAbove?: boolean
  canReveal?: boolean
}>()

const emit = defineEmits<{
  (event: 'action', action: MiniPlayerOverlayMenuAction): void
}>()

const exportTrackLabel = computed(() =>
  props.isReadOnly ? t('tracks.exportTracksCopyOnly') : t('tracks.exportTracks')
)
const mixtapeLabel = computed(() =>
  props.isReadOnly ? t('library.addToMixtapeByCopy') : t('library.addToMixtape')
)
const menu = useTemplateRef<HTMLDivElement>('menu')

const handleKeydown = (event: KeyboardEvent) => {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.isComposing ||
    event.keyCode === 229
  )
    return
  const buttons = Array.from(menu.value?.querySelectorAll('button') ?? [])
  if (!buttons.length) return
  const index = buttons.findIndex((button) => button === document.activeElement)
  if (event.key === 'Tab') {
    event.preventDefault()
    const nextIndex = event.shiftKey
      ? index <= 0
        ? buttons.length - 1
        : index - 1
      : index < 0
        ? 0
        : (index + 1) % buttons.length
    buttons[nextIndex]?.focus()
    return
  }
  if (event.shiftKey) return
  switch (event.key.toLowerCase()) {
    case 'arrowdown':
      buttons[index < 0 ? 0 : (index + 1) % buttons.length]?.focus()
      break
    case 'arrowup':
      buttons[
        index < 0 ? buttons.length - 1 : (index + buttons.length - 1) % buttons.length
      ]?.focus()
      break
    case 'home':
      buttons[0]?.focus()
      break
    case 'end':
      buttons.at(-1)?.focus()
      break
    case 'q':
      if (!event.repeat) emit('action', props.isReadOnly ? 'copyToFilter' : 'moveToFilter')
      break
    case 'e':
      if (!event.repeat) emit('action', props.isReadOnly ? 'copyToCurated' : 'moveToCurated')
      break
    case 'f':
      if (!event.repeat && (!props.isReadOnly || props.canDeleteLocalDownload))
        emit('action', 'delete')
      break
    default:
      return
  }
  event.preventDefault()
}

onMounted(() => {
  menu.value?.querySelector('button')?.focus()
  window.addEventListener('keydown', handleKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div ref="menu" class="more-menu unselectable" role="menu" tabindex="-1">
    <div class="more-menu__content">
      <div class="more-menu__section">
        <button type="button" role="menuitem" class="menuButton" @click="emit('action', 'export')">
          <span>{{ exportTrackLabel }}</span>
        </button>
      </div>
      <div class="more-menu__section">
        <button
          type="button"
          role="menuitem"
          v-if="!isReadOnly"
          class="menuButton"
          @click="emit('action', 'moveToFilter')"
        >
          <div>
            <span>{{ t('library.moveToFilter') }}</span>
          </div>
          <div class="shortcut">
            <span class="shortcut-icon" aria-hidden="true"></span><span>Q</span>
          </div>
        </button>
        <button
          type="button"
          role="menuitem"
          v-if="!isReadOnly"
          class="menuButton"
          @click="emit('action', 'moveToCurated')"
        >
          <div>
            <span>{{ t('library.moveToCurated') }}</span>
          </div>
          <div class="shortcut">
            <span class="shortcut-icon" aria-hidden="true"></span><span>E</span>
          </div>
        </button>
        <button
          type="button"
          role="menuitem"
          class="menuButton"
          @click="emit('action', 'copyToFilter')"
        >
          <div>
            <span>{{ t('library.copyToFilter') }}</span>
          </div>
          <div v-if="isReadOnly" class="shortcut">
            <span class="shortcut-icon" aria-hidden="true"></span><span>Q</span>
          </div>
        </button>
        <button
          type="button"
          role="menuitem"
          class="menuButton"
          @click="emit('action', 'copyToCurated')"
        >
          <div>
            <span>{{ t('library.copyToCurated') }}</span>
          </div>
          <div v-if="isReadOnly" class="shortcut">
            <span class="shortcut-icon" aria-hidden="true"></span><span>E</span>
          </div>
        </button>
        <button
          type="button"
          role="menuitem"
          class="menuButton"
          @click="emit('action', 'addToSet')"
        >
          <span>{{ t('library.addToSet') }}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          class="menuButton"
          @click="emit('action', 'addToMixtape')"
        >
          <span>{{ mixtapeLabel }}</span>
        </button>
      </div>
      <div v-if="!isReadOnly || canDeleteLocalDownload" class="more-menu__section">
        <button type="button" role="menuitem" class="menuButton" @click="emit('action', 'delete')">
          <div>
            <span
              >{{
                t(
                  canDeleteLocalDownload
                    ? 'netease.removeLocalFile'
                    : isAudition
                      ? 'tracks.removeFromAudition'
                      : 'tracks.deleteTracks'
                )
              }}
            </span>
          </div>
          <div class="shortcut">
            <span class="shortcut-icon" aria-hidden="true"></span><span>F</span>
          </div>
        </button>
        <button
          type="button"
          role="menuitem"
          v-if="canDeleteAllAbove"
          class="menuButton"
          @click="emit('action', 'deleteAllAbove')"
        >
          <span>{{
            t(isAudition ? 'tracks.removeAboveFromAudition' : 'tracks.deleteAllAbove')
          }}</span>
        </button>
      </div>
      <div v-if="canReveal" class="more-menu__section">
        <button
          type="button"
          role="menuitem"
          class="menuButton"
          @click="emit('action', 'showInExplorer')"
        >
          <span>{{ t('tracks.showInFileExplorer') }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.more-menu {
  width: 100vw;
  max-height: 100vh;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-y: auto;
  font-size: 14px;
  color: var(--text);
  box-sizing: border-box;
}

.more-menu__section {
  padding: 5px;
  border-bottom: 1px solid var(--border);

  &:last-child {
    border-bottom: none;
  }
}

.menuButton {
  width: 100%;
  box-sizing: border-box;
  border: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: start;
  display: flex;
  justify-content: space-between;
  padding: 5px 20px;
  border-radius: 5px;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background-color: var(--accent);
    color: #ffffff;
    outline: none;
  }
}

.shortcut {
  display: flex;
  align-items: center;
  justify-content: flex-end;

  .shortcut-icon {
    width: 14px;
    height: 14px;
    margin-right: 5px;
    flex: 0 0 auto;
    background: currentColor;
    opacity: 0.78;
    -webkit-mask: url('@renderer/assets/shortcutIcon.svg') center / contain no-repeat;
    mask: url('@renderer/assets/shortcutIcon.svg') center / contain no-repeat;
  }

  span {
    display: inline-block;
    width: 1.5ch;
    text-align: center;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace;
  }
}
</style>
