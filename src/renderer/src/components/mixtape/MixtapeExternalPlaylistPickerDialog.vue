<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import type {
  ExternalPlaylistChoice,
  ExternalPlaylistFormatId
} from '@renderer/composables/mixtape/externalPlaylistImportFlow'

const props = defineProps<{
  filePath: string
  format: ExternalPlaylistFormatId
  playlists: readonly ExternalPlaylistChoice[]
  busy?: boolean
}>()

const emit = defineEmits<{
  confirm: [playlistIndex: number]
  cancel: []
}>()

const { t } = useI18n()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const { formatChord } = useMixtapeShortcutLabels()

const query = ref('')
const selectedIndex = ref(props.playlists[0]?.index ?? 0)
const searchRef = ref<HTMLInputElement>()
const listRef = ref<HTMLElement>()

const sourceFileName = computed(() => {
  const parts = props.filePath.split(/[\\/]/)
  return parts[parts.length - 1] || props.filePath
})

const formatBadge = computed(() =>
  props.format === 'rekordbox-xml'
    ? 'Rekordbox XML'
    : props.format === 'traktor-nml'
      ? 'Traktor NML'
      : 'M3U8'
)

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase()
  if (!needle) return props.playlists
  return props.playlists.filter((item) => {
    const hay = [item.name, item.folderPath, ...item.sampleTitles].join(' ').toLowerCase()
    return hay.includes(needle)
  })
})

watch(filtered, (list) => {
  if (list.length > 0 && !list.some((item) => item.index === selectedIndex.value)) {
    selectedIndex.value = list[0].index
  }
})

function scrollSelectedIntoView() {
  void nextTick(() => {
    listRef.value
      ?.querySelector<HTMLElement>(`[data-playlist-idx="${selectedIndex.value}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  })
}

function stepSelection(delta: 1 | -1) {
  const list = filtered.value
  if (!list.length) return
  const curPos = list.findIndex((item) => item.index === selectedIndex.value)
  const nextPos = curPos < 0 ? 0 : Math.max(0, Math.min(list.length - 1, curPos + delta))
  selectedIndex.value = list[nextPos].index
  scrollSelectedIntoView()
}

function confirmSelection() {
  if (props.busy || !filtered.value.length) return
  const valid = filtered.value.some((item) => item.index === selectedIndex.value)
  emit('confirm', valid ? selectedIndex.value : filtered.value[0].index)
}

function handleCancel() {
  if (props.busy) return
  closeWithAnimation(() => emit('cancel'))
}

function onDialogKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    handleCancel()
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    stepSelection(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    stepSelection(-1)
    return
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    event.stopPropagation()
    confirmSelection()
  }
}

onMounted(() => {
  void nextTick(() => searchRef.value?.focus())
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @keydown="onDialogKeydown"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner picker-dialog"
      role="dialog"
      aria-modal="true"
      data-external-playlist-picker
    >
      <div class="dialog-title dialog-header">
        <span>{{ t('mixtape.studio.externalPlaylistPicker.title') }}</span>
        <span class="picker-format-badge">{{ formatBadge }}</span>
      </div>
      <div class="picker-body">
        <div class="picker-source">
          <span class="picker-source__name">{{ sourceFileName }}</span>
          <span class="picker-source__count">{{
            t('mixtape.studio.externalPlaylistPicker.foundCount', { count: playlists.length })
          }}</span>
        </div>
        <input
          ref="searchRef"
          v-model="query"
          type="text"
          class="picker-search"
          data-external-playlist-search
          :placeholder="t('mixtape.studio.externalPlaylistPicker.searchPlaceholder')"
        />
        <div ref="listRef" class="picker-list" role="listbox">
          <button
            v-for="item in filtered"
            :key="item.index"
            type="button"
            role="option"
            class="picker-row"
            :data-playlist-idx="item.index"
            :aria-selected="selectedIndex === item.index"
            :disabled="busy"
            @click="selectedIndex = item.index"
            @dblclick="
              () => {
                selectedIndex = item.index
                confirmSelection()
              }
            "
          >
            <div class="picker-row__head">
              <span v-if="item.folderPath" class="picker-row__folder">{{ item.folderPath }} /</span>
              <strong class="picker-row__name">{{ item.name }}</strong>
              <span class="picker-row__badge">{{
                t('mixtape.studio.externalPlaylistPicker.trackCount', { count: item.trackCount })
              }}</span>
            </div>
            <div v-if="item.sampleTitles.length" class="picker-row__preview">
              {{ item.sampleTitles.join(' · ') }}
            </div>
          </button>
          <div v-if="!filtered.length" class="picker-empty">
            {{ t('mixtape.studio.externalPlaylistPicker.noMatch') }}
          </div>
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('mixtape.studio.externalPlaylistPicker.confirm')"
        :action-shortcut="formatChord('Enter')"
        :action-disabled="busy || !filtered.length"
        @confirm="confirmSelection"
        @cancel="handleCancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.picker-dialog {
  width: min(460px, calc(100vw - 24px));
  max-height: calc(100vh - 36px);
  display: flex;
  flex-direction: column;
}
.dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.picker-format-badge {
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
}
.picker-body {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  flex: 1 1 auto;
}
.picker-source {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
.picker-source__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-weight: 600;
}
.picker-source__count {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}
.picker-search {
  width: 100%;
  height: 30px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 13px;
  outline: none;

  &:focus {
    border-color: var(--accent);
  }
}
.picker-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 290px;
  overflow-y: auto;
  padding-right: 2px;
}
.picker-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 7px 10px;
  text-align: left;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.picker-row:hover:enabled {
  background: var(--hover);
}
.picker-row[aria-selected='true'] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
}
.picker-row__head {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.picker-row__folder {
  color: var(--text-secondary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 45%;
}
.picker-row__name {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1 1 auto;
}
.picker-row__badge {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 9px;
  background: var(--bg);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.picker-row__preview {
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.picker-empty {
  padding: 20px 8px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
