<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import pkg from '../../../../../package.json'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { SETTINGS_PAGES, type SettingsPageId } from './settingsCatalog'

const props = defineProps<{
  searchQuery: string
  activePage: SettingsPageId
  searchActive: boolean
}>()

const emits = defineEmits<{
  (e: 'update:searchQuery', value: string): void
  (e: 'openPage', page: SettingsPageId): void
  (e: 'searchResult', activate: boolean): void
  (e: 'previousControl'): void
}>()

const searchInput = ref<HTMLInputElement | null>(null)

const nav = ref<HTMLElement | null>(null)
let navResizeObserver: ResizeObserver | undefined

const revealActiveCategory = () => {
  const bar = nav.value
  if (!bar || bar.scrollWidth <= bar.clientWidth) return
  const active = bar.querySelector('.settings-nav-item--active')
  if (!active) return
  const bounds = bar.getBoundingClientRect()
  const item = active.getBoundingClientRect()
  if (item.left < bounds.left) bar.scrollLeft += item.left - bounds.left
  else if (item.right > bounds.right) bar.scrollLeft += item.right - bounds.right
}

watch([() => props.activePage, () => props.searchActive], revealActiveCategory, { flush: 'post' })
onMounted(() => {
  if (!nav.value) return
  navResizeObserver = new ResizeObserver(revealActiveCategory)
  navResizeObserver.observe(nav.value)
})
onUnmounted(() => navResizeObserver?.disconnect())

const focusSearch = () => {
  searchInput.value?.focus()
  searchInput.value?.select()
}

const handleInput = (event: Event) => {
  emits('update:searchQuery', (event.target as HTMLInputElement).value)
}

const clearSearch = () => {
  emits('update:searchQuery', '')
  focusSearch()
}

function handleResultKey(event: KeyboardEvent) {
  if (
    !props.searchActive ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.repeat
  )
    return
  event.preventDefault()
  event.stopPropagation()
  emits('searchResult', event.key === 'Enter')
}

defineExpose({ focusSearch })
</script>

<template>
  <aside class="settings-sidebar">
    <div class="settings-search">
      <input
        ref="searchInput"
        class="settings-search__input"
        type="text"
        :value="props.searchQuery"
        :aria-label="t('settings.shell.searchPlaceholder')"
        :placeholder="t('settings.shell.searchPlaceholder')"
        spellcheck="false"
        @input="handleInput"
        @keydown.shift.tab.exact.prevent="emits('previousControl')"
        @keydown.enter="handleResultKey"
        @keydown.down="handleResultKey"
      />
      <bubbleBoxTrigger
        v-if="props.searchQuery"
        tag="button"
        type="button"
        class="settings-search__clear"
        :title="t('settings.shell.clearSearch')"
        :aria-label="t('settings.shell.clearSearch')"
        @click="clearSearch"
      >
        ×
      </bubbleBoxTrigger>
    </div>

    <nav ref="nav" class="settings-nav" :aria-label="t('settings.shell.title')">
      <button
        v-for="page in SETTINGS_PAGES"
        :key="page.id"
        type="button"
        class="settings-nav-item"
        :aria-current="!props.searchActive && props.activePage === page.id ? 'page' : undefined"
        :class="{
          'settings-nav-item--active': !props.searchActive && props.activePage === page.id,
          'settings-nav-item--common': page.id === 'common'
        }"
        @click="emits('openPage', page.id)"
      >
        <bubbleBoxTrigger
          tag="span"
          class="settings-nav-item__label"
          :title="t(page.labelKey)"
          :only-when-overflow="true"
        >
          {{ t(page.labelKey) }}
        </bubbleBoxTrigger>
      </button>
    </nav>

    <div class="settings-sidebar__footer">
      <span class="settings-sidebar__version">v{{ pkg.version }}</span>
    </div>
  </aside>
</template>
