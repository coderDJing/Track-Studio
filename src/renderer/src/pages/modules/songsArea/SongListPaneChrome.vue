<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import {
  SEARCH_FOCUS_PRIORITY,
  SEARCH_FOCUS_WINDOW_SCOPE,
  useSearchFocusTarget
} from '@renderer/composables/useSearchFocus'
const props = withDefaults(
  defineProps<{
    title: string | string[]
    closable?: boolean
    placeholder?: string
    pane?: SongsAreaPaneKey
  }>(),
  {
    closable: true,
    pane: 'single'
  }
)
const runtime = useRuntimeStore()
const titleSegments = computed(() => (Array.isArray(props.title) ? props.title : [props.title]))
const parentPath = computed(() => titleSegments.value.slice(0, -1).join(' › '))
const query = defineModel<string>('query', { required: true })
const emit = defineEmits<{ (event: 'close'): void }>()
const searchInput = useTemplateRef<HTMLInputElement>('searchInput')
const clearSearch = () => {
  query.value = ''
  searchInput.value?.focus()
}
const handleSearchEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  if (query.value) {
    query.value = ''
    searchInput.value?.focus()
    return
  }
  const paneRoot = searchInput.value?.closest('.songs-pane-header')?.parentElement
  const listTarget = paneRoot
    ? Array.from(paneRoot.querySelectorAll<HTMLElement>('[tabindex="0"], [tabindex="-1"]')).find(
        (el) => !el.closest('.songs-pane-header')
      )
    : undefined
  if (listTarget) {
    listTarget.focus({ preventScroll: true })
  } else {
    searchInput.value?.blur()
  }
  runtime.focusArea = 'songsArea'
}
useSearchFocusTarget({
  getInput: () => searchInput.value,
  scope: SEARCH_FOCUS_WINDOW_SCOPE,
  priority: () => {
    if (runtime.focusArea !== 'songsArea') return -1
    if (
      !runtime.songsAreaPanels.splitEnabled ||
      props.pane === runtime.songsAreaPanels.activePane
    ) {
      return SEARCH_FOCUS_PRIORITY.songsPane
    }
    return SEARCH_FOCUS_PRIORITY.sidebar - 1
  }
})
</script>
<template>
  <div class="songs-pane-header" data-native-space-activation>
    <div class="songs-pane-header__title-group">
      <bubbleBoxTrigger class="songs-pane-header__path" :title="titleSegments.join(' › ')">
        <template v-if="parentPath">
          <span class="songs-pane-header__parent">{{ parentPath }}</span>
          <span class="songs-pane-header__separator" aria-hidden="true">›</span>
        </template>
        <span class="songs-pane-header__title">{{ titleSegments.at(-1) }}</span>
      </bubbleBoxTrigger>
      <slot name="title-actions" />
    </div>
    <slot />
    <div
      class="songs-pane-header__search"
      @click.stop
      @keydown.stop
      @keydown.esc="handleSearchEscape"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="6.5" cy="6.5" r="4.25" />
        <path d="m10 10 3.5 3.5" />
      </svg>
      <input
        ref="searchInput"
        v-model="query"
        type="text"
        :placeholder="placeholder || t('tracks.playlistSearchPlaceholder')"
        :aria-label="placeholder || t('tracks.playlistSearchPlaceholder')"
        autocomplete="off"
        spellcheck="false"
      />
      <bubbleBoxTrigger
        v-if="query"
        tag="button"
        class="songs-pane-header__button songs-pane-header__clear"
        type="button"
        :title="t('tracks.clearPlaylistSearch')"
        :aria-label="t('tracks.clearPlaylistSearch')"
        @click.stop="clearSearch"
      >
        <span aria-hidden="true">×</span>
      </bubbleBoxTrigger>
    </div>
    <bubbleBoxTrigger
      v-if="closable"
      tag="button"
      class="songs-pane-header__button"
      type="button"
      :title="t('common.close')"
      :aria-label="t('common.close')"
      @click.stop="emit('close')"
    >
      <span aria-hidden="true">×</span>
    </bubbleBoxTrigger>
  </div>
</template>
<style scoped lang="scss" src="./SongListPaneChrome.scss"></style>
