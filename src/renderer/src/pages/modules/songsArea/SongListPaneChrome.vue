<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
const props = withDefaults(
  defineProps<{ title: string | string[]; closable?: boolean; placeholder?: string }>(),
  {
    closable: true
  }
)
const titleSegments = computed(() => (Array.isArray(props.title) ? props.title : [props.title]))
const parentPath = computed(() => titleSegments.value.slice(0, -1).join(' › '))
const query = defineModel<string>('query', { required: true })
const emit = defineEmits<{ (event: 'close'): void }>()
const searchInput = useTemplateRef<HTMLInputElement>('searchInput')
const clearSearch = () => {
  query.value = ''
  searchInput.value?.focus()
}
</script>
<template>
  <div class="songs-pane-header">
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
    <div class="songs-pane-header__search" @click.stop @keydown.stop>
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
        @keydown.esc.prevent="clearSearch"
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
