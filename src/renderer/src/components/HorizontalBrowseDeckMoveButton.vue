<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import type { LibraryTransferActionMode } from '@renderer/utils/libraryTransfer'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useAnchoredMenuPopover } from '@renderer/composables/useAnchoredMenuPopover'

type MoveSongsLibraryName = 'CuratedLibrary' | 'FilterLibrary' | 'MixtapeLibrary'

const props = defineProps<{
  deck: 'top' | 'bottom'
  disabled: boolean
  readOnlySource: boolean
  label?: string
}>()

const emit = defineEmits<{
  (
    event: 'select-target',
    target: MoveSongsLibraryName,
    actionMode?: LibraryTransferActionMode
  ): void
}>()

const runtime = useRuntimeStore()
const menuUuid = `horizontal-browse-deck-move-${uuidV4()}`
const menuOpen = ref(false)
const triggerRef = ref<HTMLButtonElement | null>(null)
const menuRef = ref<HTMLDivElement | null>(null)
const transferShortcut = (key: 'Q' | 'E') => (props.deck === 'bottom' ? `Shift+${key}` : key)

const closeMenu = () => {
  if (runtime.activeMenuUUID === menuUuid) {
    runtime.activeMenuUUID = ''
  }
  menuOpen.value = false
}

const { popoverStyle, handleMenuKeydown } = useAnchoredMenuPopover({
  open: menuOpen,
  anchor: triggerRef,
  panel: menuRef,
  scopeId: menuUuid,
  width: 188,
  maxHeight: () => Math.max(140, window.innerHeight - 56),
  onClose: closeMenu
})

watch(
  () => runtime.activeMenuUUID,
  (value) => {
    if (value !== menuUuid) {
      menuOpen.value = false
    }
  }
)

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled && menuOpen.value) {
      closeMenu()
    }
  }
)

const addToMixtapeLabel = computed(() =>
  props.readOnlySource ? t('library.addToMixtapeByCopy') : t('library.addToMixtape')
)

const toggleMenu = () => {
  if (props.disabled) return
  if (menuOpen.value) {
    closeMenu()
    return
  }
  runtime.activeMenuUUID = menuUuid
  menuOpen.value = true
}

const handleSelectTarget = (
  target: MoveSongsLibraryName,
  actionMode?: LibraryTransferActionMode
) => {
  closeMenu()
  emit('select-target', target, actionMode)
}

onUnmounted(() => {
  if (runtime.activeMenuUUID === menuUuid) {
    runtime.activeMenuUUID = ''
  }
})
</script>

<template>
  <div class="deck-move-button" @click.stop>
    <button
      ref="triggerRef"
      type="button"
      class="deck-move-button__trigger"
      data-native-space-activation
      :disabled="props.disabled"
      :class="{ 'is-open': menuOpen }"
      aria-haspopup="menu"
      :aria-expanded="menuOpen"
      @click.stop="toggleMenu"
    >
      <span>{{ props.label ?? t('library.moveSong') }}</span>
      <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <path d="M2.25 4.5 6 8.25 9.75 4.5" fill="none" stroke="currentColor" stroke-width="1.5" />
      </svg>
    </button>

    <Teleport to="body">
      <transition name="fade">
        <div
          v-if="menuOpen"
          ref="menuRef"
          class="deck-move-button__menu unselectable"
          data-horizontal-browse-popover
          data-native-space-activation
          role="menu"
          tabindex="-1"
          :aria-label="props.label ?? t('library.moveSong')"
          :style="popoverStyle"
          @click.stop
          @keydown="handleMenuKeydown"
        >
          <bubbleBoxTrigger
            v-if="!props.readOnlySource"
            tag="button"
            role="menuitem"
            :title="t('library.moveToFilter')"
            :shortcut="transferShortcut('Q')"
            type="button"
            class="deck-move-button__menu-item"
            @click.stop="handleSelectTarget('FilterLibrary', 'move')"
          >
            {{ t('library.moveToFilter') }}
          </bubbleBoxTrigger>
          <bubbleBoxTrigger
            v-if="!props.readOnlySource"
            tag="button"
            role="menuitem"
            :title="t('library.moveToCurated')"
            :shortcut="transferShortcut('E')"
            type="button"
            class="deck-move-button__menu-item"
            @click.stop="handleSelectTarget('CuratedLibrary', 'move')"
          >
            {{ t('library.moveToCurated') }}
          </bubbleBoxTrigger>
          <bubbleBoxTrigger
            tag="button"
            role="menuitem"
            :title="props.readOnlySource ? t('library.copyToFilter') : ''"
            :shortcut="props.readOnlySource ? transferShortcut('Q') : ''"
            type="button"
            class="deck-move-button__menu-item"
            @click.stop="handleSelectTarget('FilterLibrary', 'copy')"
          >
            {{ t('library.copyToFilter') }}
          </bubbleBoxTrigger>
          <bubbleBoxTrigger
            tag="button"
            role="menuitem"
            :title="props.readOnlySource ? t('library.copyToCurated') : ''"
            :shortcut="props.readOnlySource ? transferShortcut('E') : ''"
            type="button"
            class="deck-move-button__menu-item"
            @click.stop="handleSelectTarget('CuratedLibrary', 'copy')"
          >
            {{ t('library.copyToCurated') }}
          </bubbleBoxTrigger>
          <button
            type="button"
            role="menuitem"
            class="deck-move-button__menu-item"
            @click.stop="handleSelectTarget('MixtapeLibrary')"
          >
            {{ addToMixtapeLabel }}
          </button>
        </div>
      </transition>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.deck-move-button {
  position: relative;
  flex: 0 0 auto;
  margin-left: auto;
}

.deck-move-button__trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 22px;
  min-width: 84px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 11px;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  box-sizing: border-box;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
}

.deck-move-button__trigger:hover:not(:disabled),
.deck-move-button__trigger.is-open {
  border-color: var(--accent);
  background: var(--hover);
}

.deck-move-button__trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}

.deck-move-button__trigger:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}

.deck-move-button__trigger svg {
  width: 12px;
  height: 12px;
  flex: 0 0 auto;
}

.deck-move-button__menu {
  position: fixed;
  min-width: 180px;
  padding: 4px;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--bg-elev);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
  box-sizing: border-box;
  overflow-y: auto;
  overscroll-behavior: contain;
  outline: none;
  z-index: var(--z-popover);
}

.deck-move-button__menu-item {
  width: 100%;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  text-align: left;
  font-size: 12px;
  line-height: 1.25;
  padding: 6px 8px;
  cursor: pointer;
  transition:
    background-color 0.1s ease,
    color 0.1s ease;
}

.deck-move-button__menu-item:hover,
.deck-move-button__menu-item:focus-visible {
  background: var(--hover);
  color: var(--text-bright, var(--text));
  outline: none;
}

.deck-move-button__menu-item:focus-visible {
  border-color: var(--accent);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.12s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
