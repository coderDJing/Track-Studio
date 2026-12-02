<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useId, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import type { SetTrackLocation, SetTrackLookup } from '@shared/setTrackLocations'
import { t } from '@renderer/utils/translate'
import { findDirPathByUuid } from '@renderer/utils/libraryUtils'
import utils from '@renderer/utils/utils'

const props = defineProps<{ songName: string; query: SetTrackLookup }>()
const emit = defineEmits<{ close: []; locate: [location: SetTrackLocation] }>()
const heading = useId()
const scope = `set-locations-${heading}`
const locations = shallowRef<SetTrackLocation[]>([])
const folderPaths = computed(() => {
  const paths = new Map<string, string>()
  for (const { playlistUuid } of locations.value) {
    if (paths.has(playlistUuid)) continue
    // library / SetLibrary / folders / playlist
    const folders = findDirPathByUuid(playlistUuid).split('/').slice(2, -1)
    paths.set(playlistUuid, folders.join(' / '))
  }
  return paths
})
const status = ref('common.loading')
const closeButton = useTemplateRef<HTMLButtonElement>('closeButton')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const close = () => closeWithAnimation(() => emit('close'))
const locate = (row: SetTrackLocation) => closeWithAnimation(() => emit('locate', row))
onMounted(async () => {
  closeButton.value?.focus()
  hotkeys('esc', scope, close)
  utils.setHotkeysScpoe(scope)
  try {
    locations.value = await window.electron.ipcRenderer.invoke('setList:track-locations', {
      ...props.query
    })
    status.value = locations.value.length ? '' : 'library.setLocationsEmpty'
  } catch (error) {
    console.error('[setList] lookup track locations failed', error)
    status.value = 'library.setLocationsFailed'
  }
})
onUnmounted(() => {
  hotkeys.unbind('esc', scope)
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div class="dialog" :class="{ 'dialog-visible': dialogVisible }">
    <section
      v-dialog-drag="'.dialog-title'"
      class="inner locations-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="heading"
    >
      <div :id="heading" class="dialog-title dialog-header">
        {{ t('library.viewSetLocations') }}
      </div>
      <div class="locations-body">
        <p class="song-name">{{ songName }}</p>
        <p v-if="status" role="status">{{ t(status) }}</p>
        <ul v-else class="location-list">
          <li v-for="row in locations" :key="row.itemId" class="location">
            <div :id="`${heading}-name-${row.itemId}`" class="set-name">
              {{ row.playlistName }}
              <small v-if="folderPaths.get(row.playlistUuid)" class="folder">
                <span aria-hidden="true" class="folder-icon"></span>
                <span>{{ folderPaths.get(row.playlistUuid) }}</span>
              </small>
            </div>
            <span :id="`${heading}-position-${row.itemId}`" class="position">{{
              t('library.setLocationPosition', { position: row.position })
            }}</span>
            <button
              class="button button--compact locate-button"
              type="button"
              :aria-describedby="`${heading}-name-${row.itemId} ${heading}-position-${row.itemId}`"
              @click="locate(row)"
            >
              {{ t('tracks.versionLocate') }}
            </button>
          </li>
        </ul>
      </div>
      <div class="dialog-footer">
        <button ref="closeButton" type="button" class="button" @click="close">
          {{ t('common.close') }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped lang="scss">
.locations-dialog {
  width: min(420px, 90vw);
  max-height: 75vh;
  display: flex;
  flex-direction: column;
}
.locations-body {
  overflow-y: auto;
  padding: 0 16px 12px;
  overflow-wrap: anywhere;
}
.song-name {
  margin: 8px 0 12px;
  font-weight: 600;
}
.location-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.location {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  border-top: 1px solid var(--border);
  padding: 9px 6px;
}
.folder {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin-top: 2px;
  font-size: 12px;
}
.folder-icon {
  flex: 0 0 14px;
  height: 14px;
  align-self: flex-start;
  margin-top: 1px;
  background-color: currentColor;
  mask: url('@renderer/assets/folder.svg') center / contain no-repeat;
}
.locate-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.folder,
.position,
[role='status'] {
  color: var(--text-secondary);
}
.position {
  font-variant-numeric: tabular-nums;
}
</style>
