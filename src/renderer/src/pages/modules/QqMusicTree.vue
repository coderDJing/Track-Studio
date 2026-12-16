<script setup lang="ts">
import { computed, onScopeDispose, provide, watchEffect } from 'vue'
import type { IDir } from 'src/types/globals'
import { getQqPlaylistId, qqPlaylistUuid, type QqPlaylist } from '@shared/qqMusic'
import LibraryArea from './libraryArea.vue'
import {
  virtualLibraryRoot,
  virtualLibraryTreeKey
} from '@renderer/components/libraryItem/virtualLibraryTree'
import { t } from '@renderer/utils/translate'
const props = defineProps<{
  lists: QqPlaylist[]
  downloaded: QqPlaylist
  syncing: boolean
}>()
const emit = defineEmits<{
  open: [id: string]
  menu: [event: MouseEvent, id: string]
  rootMenu: [event: MouseEvent]
}>()
const leaf = (p: QqPlaylist, order: number): IDir => ({
  uuid: qqPlaylistUuid(p.id),
  type: 'songList',
  dirName: p.kind === 'liked' ? t('qqMusic.liked') : p.name,
  trackCount: p.count,
  order
})
const roots = computed<IDir[]>(() => {
  const nodes = [
    leaf(props.downloaded, 0),
    ...props.lists.filter((p) => p.kind === 'liked').map(leaf)
  ]
  for (const kind of ['created', 'favorite', 'album'] as const) {
    const children = props.lists.filter((p) => p.kind === kind).map(leaf)
    if (children.length)
      nodes.push({
        uuid: 'qqmusic:group:' + kind,
        type: 'dir',
        dirName: t(kind === 'album' ? 'qqMusic.savedAlbums' : 'qqMusic.' + kind),
        children
      })
  }
  return nodes
})
const index = computed(
  () =>
    new Map(
      roots.value
        .flatMap((node) => [node, ...(node.children || [])])
        .map((node) => [node.uuid, node])
    )
)
const root = computed<IDir>(() => ({
  uuid: 'qqmusic:root',
  type: 'library',
  dirName: 'QqMusicLibrary',
  children: roots.value
}))
watchEffect(() => {
  virtualLibraryRoot.value = root.value
})
onScopeDispose(() => {
  if (virtualLibraryRoot.value === root.value) virtualLibraryRoot.value = null
})
provide(virtualLibraryTreeKey, {
  lookup: (uuid) => index.value.get(uuid) || null,
  root: () => root.value,
  depth: (uuid) => (roots.value.some((n) => n.uuid === uuid) ? 0 : 1),
  open: (uuid) => emit('open', getQqPlaylistId(uuid)),
  menu: (event, uuid) => {
    const id = getQqPlaylistId(uuid)
    if (id) emit('menu', event, id)
    else emit('rootMenu', event)
  }
})
</script>
<template>
  <LibraryArea
    :uuid="root.uuid"
    :virtual-root="root"
    :virtual-empty-hint="t(syncing ? 'qqMusic.syncingLibraryHint' : 'qqMusic.emptyLibraryHint')"
    :virtual-syncing="syncing"
    :virtual-show-hint="!syncing && lists.length === 0"
    @virtual-menu="emit('rootMenu', $event)"
  >
    <template #title
      ><slot name="title">{{ t('qqMusic.name') }}</slot></template
    >
  </LibraryArea>
</template>
