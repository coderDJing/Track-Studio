<script setup lang="ts">
import { ref } from 'vue'
import icloudIcon from '@renderer/assets/icloud.svg?asset'
import rightClickMenu from '@renderer/components/rightClickMenu'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { canExportSourceToIcloud, dropLocalSongsOnIcloud } from '@renderer/utils/icloudDrag'
import {
  isSongCartDrag,
  performSongCartDrop,
  reportSongCartTarget
} from '@renderer/utils/songCart/songCartDragOut'
import { t } from '@renderer/utils/translate'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import { hideIcloudLibraryIcon } from '@renderer/utils/icloudLibraryPreferences'
// Vite inlines small SVGs as data URLs containing raw parentheses / apostrophes.
// An unquoted url(...) becomes a CSS BadUrl and leaves a solid background square.
const iconMask = `url(${JSON.stringify(icloudIcon)})`
const runtime = useRuntimeStore()
const dropHover = ref(false)
const dragOver = (event: DragEvent) => {
  if (isSongCartDrag()) {
    event.stopPropagation()
    const result = reportSongCartTarget(event, { kind: 'icloud' })
    dropHover.value = result.accepted
    return
  }
  if (event.dataTransfer?.types.includes('application/x-song-drag')) {
    const allowed = canExportSourceToIcloud(
      runtime.dragSourceSongListUUID,
      runtime.songDragCartOnly
    )
    event.stopPropagation()
    if (allowed) event.preventDefault()
    event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
    dropHover.value = allowed
  }
}
const dragLeave = (event: DragEvent) => {
  if (
    event.currentTarget instanceof HTMLElement &&
    event.relatedTarget instanceof Node &&
    event.currentTarget.contains(event.relatedTarget)
  ) {
    return
  }
  dropHover.value = false
}
const drop = (event: DragEvent) => {
  dropHover.value = false
  if (isSongCartDrag()) {
    event.preventDefault()
    event.stopPropagation()
    void performSongCartDrop({ kind: 'icloud' })
    return true
  }
  if (!canExportSourceToIcloud(runtime.dragSourceSongListUUID, runtime.songDragCartOnly)) {
    return false
  }
  return dropLocalSongsOnIcloud(event, runtime.draggingSongFilePaths || [])
}
const anchor = ref<HTMLElement>()
const failed = ref(false)
async function context(event: MouseEvent) {
  const choice = await rightClickMenu({
    clickEvent: event,
    menuArr: [[{ menuName: 'icloud.hideIcon' }]]
  })
  if (choice !== 'cancel' && choice.menuName === 'icloud.hideIcon') {
    try {
      failed.value = false
      await hideIcloudLibraryIcon()
    } catch {
      failed.value = true
    }
  }
}
</script>
<template>
  <div
    class="icloud-entry"
    :class="{ 'is-active': icloudOpen, 'is-drop-hover': dropHover }"
    @contextmenu.stop.prevent="context"
    @dragover="dragOver"
    @dragleave="dragLeave"
    @drop="drop"
  >
    <button
      ref="anchor"
      type="button"
      role="tab"
      :aria-selected="icloudOpen"
      :aria-label="t('icloud.title')"
      @click="icloudOpen = true"
    >
      <span
        class="sidebar-icon"
        :class="{ 'is-active': icloudOpen }"
        :style="{ '--icon-mask': iconMask }"
        aria-hidden="true"
      />
    </button>
    <bubbleBox :dom="anchor" :title="t(failed ? 'icloud.preferenceFailed' : 'icloud.title')" />
  </div>
</template>
<style scoped>
.icloud-entry {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  width: 45px;
  height: 45px;
}
.icloud-entry.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  width: 2px;
  height: 100%;
  background: var(--accent);
}
.icloud-entry.is-drop-hover button {
  background: var(--drag-target-fill, var(--hover));
  box-shadow:
    inset 0 0 0 1.5px var(--accent),
    0 0 10px var(--drag-line-glow, transparent);
}
.icloud-entry.is-drop-hover .sidebar-icon {
  opacity: 1;
  color: var(--accent);
}
button {
  display: grid;
  place-items: center;
  width: 40px;
  height: 38px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text);
  cursor: pointer;
}
button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}
.sidebar-icon {
  display: inline-block;
  width: 25px;
  height: 25px;
  opacity: var(--sidebar-icon-opacity);
  background-color: currentColor;
  mask-image: var(--icon-mask);
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
  -webkit-mask-image: var(--icon-mask);
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-position: center;
  -webkit-mask-size: contain;
  transition:
    opacity 0.15s ease,
    color 0.15s ease;
}
.icloud-entry:hover .sidebar-icon,
button:focus-visible .sidebar-icon {
  opacity: 0.85;
}
.icloud-entry .sidebar-icon.is-active {
  opacity: 1;
  color: var(--text-bright, var(--text));
}
</style>
