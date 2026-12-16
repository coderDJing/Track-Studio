<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch, type CSSProperties } from 'vue'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import { OVERLAY_GAP, OVERLAY_TOP } from '@renderer/utils/overlayLayout'
import type { ISongInfo } from '../../../types/globals'
import {
  getMusicSearchOpenFailedMessageKey,
  openMusicSearch,
  resolveMusicSearch,
  type MusicSearchMode,
  type MusicSearchProvider
} from '@renderer/utils/musicSearch'

const SUBMENU_WIDTH = 200
const props = defineProps<{ song: ISongInfo | null }>()
const emit = defineEmits<{ close: [] }>()
const musicSearchSubmenu = ref<MusicSearchProvider | null>(null)
const groupRef = ref<HTMLDivElement | null>(null)
const submenuRef = ref<HTMLDivElement | null>(null)
const submenuStyle = ref<CSSProperties>({ visibility: 'hidden' })
const providerButtonRefs = new Map<MusicSearchProvider, HTMLButtonElement>()
let closeTimer: ReturnType<typeof setTimeout> | null = null

const providers = ['netease', 'spotify'] as const
const modes = [
  ['titleArtist', 'TitleArtist'],
  ['title', 'Title'],
  ['artist', 'Artist'],
  ['album', 'Album']
] as const

const setProviderButtonRef = (provider: MusicSearchProvider, el: unknown) => {
  if (el instanceof HTMLButtonElement) providerButtonRefs.set(provider, el)
  else providerButtonRefs.delete(provider)
}

const clearCloseTimer = () => {
  if (closeTimer !== null) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
}

const positionSubmenu = async (provider: MusicSearchProvider) => {
  const trigger = providerButtonRefs.get(provider)
  if (!trigger) return
  await nextTick()
  const rect = trigger.getBoundingClientRect()
  const submenuHeight = submenuRef.value?.offsetHeight || 140
  const openLeft = rect.right + SUBMENU_WIDTH + OVERLAY_GAP > window.innerWidth
  const left = openLeft
    ? Math.max(OVERLAY_GAP, rect.left - SUBMENU_WIDTH - 2)
    : Math.min(window.innerWidth - SUBMENU_WIDTH - OVERLAY_GAP, rect.right + 2)
  const top = Math.max(
    OVERLAY_TOP,
    Math.min(rect.top - 5, window.innerHeight - submenuHeight - OVERLAY_GAP)
  )
  submenuStyle.value = {
    position: 'fixed',
    left: `${left}px`,
    top: `${top}px`,
    width: `${SUBMENU_WIDTH}px`,
    visibility: 'visible'
  }
}

const openSubmenu = async (provider: MusicSearchProvider, focusFirst = false) => {
  clearCloseTimer()
  musicSearchSubmenu.value = provider
  await positionSubmenu(provider)
  if (focusFirst) {
    submenuRef.value?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }
}

const scheduleSubmenuClose = () => {
  clearCloseTimer()
  closeTimer = setTimeout(() => {
    closeTimer = null
    musicSearchSubmenu.value = null
  }, 120)
}

const closeSubmenu = (restoreFocus = false) => {
  clearCloseTimer()
  const provider = musicSearchSubmenu.value
  musicSearchSubmenu.value = null
  if (restoreFocus && provider) {
    providerButtonRefs.get(provider)?.focus({ preventScroll: true })
  }
}

const handleProviderKeydown = (provider: MusicSearchProvider, event: KeyboardEvent) => {
  if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    void openSubmenu(provider, true)
  }
}

const handleSubmenuKeydown = (event: KeyboardEvent) => {
  const buttons = Array.from(submenuRef.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])
  if (event.key === 'Tab') {
    event.preventDefault()
    event.stopPropagation()
    closeSubmenu(false)
    emit('close')
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeSubmenu(true)
    return
  }
  if (!buttons.length) return
  const index = buttons.findIndex((btn) => btn === document.activeElement)
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    buttons[index < 0 ? 0 : (index + 1) % buttons.length]?.focus({ preventScroll: true })
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    buttons[index < 0 ? buttons.length - 1 : (index + buttons.length - 1) % buttons.length]?.focus({
      preventScroll: true
    })
  } else if (event.key === 'Home') {
    event.preventDefault()
    event.stopPropagation()
    buttons[0]?.focus({ preventScroll: true })
  } else if (event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    buttons[buttons.length - 1]?.focus({ preventScroll: true })
  }
}

const showMusicSearchHint = async (messageKey: string) => {
  await confirm({
    title: t('dialog.hint'),
    content: [t(messageKey)],
    confirmShow: false
  })
}

const handleMusicSearch = async (provider: MusicSearchProvider, mode: MusicSearchMode) => {
  const song = props.song
  if (!song) return
  closeSubmenu(false)
  emit('close')
  const resolution = resolveMusicSearch(provider, mode, song)
  if (!resolution.query) {
    await showMusicSearchHint(resolution.emptyMessageKey)
    return
  }
  if (!(await openMusicSearch(provider, resolution.query))) {
    await showMusicSearchHint(getMusicSearchOpenFailedMessageKey(provider))
  }
}

const handleDocumentFocusIn = (event: FocusEvent) => {
  const target = event.target
  if (typeof Node === 'undefined' || !(target instanceof Node)) return
  if (groupRef.value?.contains(target) || submenuRef.value?.contains(target)) return
  closeSubmenu(false)
}

const handleViewportChange = () => {
  closeSubmenu(false)
}

watch(musicSearchSubmenu, (provider, _, onCleanup) => {
  if (!provider || typeof document === 'undefined' || typeof window === 'undefined') return
  document.addEventListener('focusin', handleDocumentFocusIn, true)
  window.addEventListener('scroll', handleViewportChange, true)
  window.addEventListener('resize', handleViewportChange)
  onCleanup(() => {
    document.removeEventListener('focusin', handleDocumentFocusIn, true)
    window.removeEventListener('scroll', handleViewportChange, true)
    window.removeEventListener('resize', handleViewportChange)
  })
})

onUnmounted(clearCloseTimer)
</script>
<template>
  <div
    ref="groupRef"
    style="padding: 5px 5px; border-bottom: 1px solid var(--border)"
    @mouseleave="scheduleSubmenuClose"
  >
    <button
      v-for="provider in providers"
      :key="provider"
      :ref="(el) => setProviderButtonRef(provider, el)"
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      :aria-expanded="musicSearchSubmenu === provider"
      class="menuButton hasSubmenu"
      :class="{ submenuOpen: musicSearchSubmenu === provider }"
      @mouseenter="openSubmenu(provider, false)"
      @click.stop="openSubmenu(provider, true)"
      @keydown="handleProviderKeydown(provider, $event)"
    >
      <span>{{ t('tracks.' + provider + 'Search') }}</span
      ><span style="margin-left: 8px; opacity: 0.6" aria-hidden="true">▸</span>
    </button>
  </div>
  <Teleport to="body">
    <div
      v-if="musicSearchSubmenu"
      ref="submenuRef"
      class="submenu player-music-search-submenu unselectable"
      role="menu"
      :style="submenuStyle"
      @mouseenter="clearCloseTimer"
      @mouseleave="scheduleSubmenuClose"
      @click.stop
      @keydown="handleSubmenuKeydown"
    >
      <button
        v-for="[mode, suffix] in modes"
        :key="mode"
        type="button"
        role="menuitem"
        class="menuButton"
        @click.stop="handleMusicSearch(musicSearchSubmenu, mode)"
      >
        <span>{{ t('tracks.' + musicSearchSubmenu + 'Search' + suffix) }}</span>
      </button>
    </div>
  </Teleport>
</template>
<style scoped lang="scss">
.menuButton {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  box-sizing: border-box;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  padding: 5px 20px;
  border-radius: 5px;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background-color: var(--accent);
    color: #fff;
    outline: none;
  }
}
.hasSubmenu {
  position: relative;
  &.submenuOpen {
    background-color: var(--accent);
    color: #fff;
  }
}
.submenu {
  position: fixed;
  background-color: var(--bg-elev);
  color: var(--text);
  font-size: 14px;
  border: 1px solid var(--border);
  border-radius: 5px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
  padding: 5px;
  box-sizing: border-box;
  z-index: var(--z-popover);
}
</style>
