<script setup lang="ts">
import { computed } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import SongListPaneChrome from './SongListPaneChrome.vue'
import EmptyRecycleBinIcon from '@renderer/components/EmptyRecycleBinIcon.vue'
import SetAutoOrderButton from './SetAutoOrderButton.vue'
import SetHealthButton from './SetHealthButton.vue'
import PioneerHistorySetAction from '../pioneerSongsArea/PioneerHistorySetAction.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { useHarmonicReferenceKey } from '@renderer/composables/useHarmonicReferenceKey'
import { isHarmonicMixCompatible } from '@shared/keyDisplay'
import { getPioneerHistoryId } from '@shared/pioneerUsbHistory'
import type { PioneerUsbHistorySource } from '@renderer/utils/pioneerUsbHistory'

const props = defineProps<{
  title: string | string[]
  showEmptyRecycleBinButton: boolean
  pane: SongsAreaPaneKey
  virtualPlaylistUuid?: string
  /** 「查看已下载」的合计文案（共 N 首 · 12.3GB）；空串表示不显示 */
  neteaseSummaryText?: string
  /** 已不在任何歌单的缓存数量；0 表示没有可清理的 */
  neteaseOrphanCount?: number
  /** 正在执行清理/导入操作时禁用清理缓存按钮 */
  neteaseOrphanBusy?: boolean
}>()
const searchQuery = defineModel<string>('searchQuery', { required: true })
const compatibleKeyOnly = defineModel<boolean>('compatibleKeyOnly', { required: true })
const runtime = useRuntimeStore()
const paneState = computed(() => runtime.songsAreaPanels.panes[props.pane])
const playlistUuid = computed(() => props.virtualPlaylistUuid ?? paneState.value.songListUUID)
const historySource = computed<PioneerUsbHistorySource | null>(() => {
  if (props.virtualPlaylistUuid !== undefined) return null
  const browser = paneState.value.djPlaylist?.browser
  if (!browser || browser.selectedSourceKind !== 'usb') return null
  const { selectedLibraryType, selectedPlaylistId, selectedSourceRootPath } = browser
  if (
    getPioneerHistoryId(selectedPlaylistId) === null ||
    (selectedLibraryType !== 'deviceLibrary' &&
      selectedLibraryType !== 'oneLibrary' &&
      selectedLibraryType !== 'engineLibrary')
  )
    return null
  return {
    rootPath: selectedSourceRootPath,
    libraryType: selectedLibraryType,
    playlistId: selectedPlaylistId,
    sourceKey: browser.selectedSourceKey,
    sourceName: browser.selectedSourceName
  }
})
const playlistNode = computed(() => libraryUtils.getLibraryTreeByUUID(playlistUuid.value))
const harmonicReferenceKey = useHarmonicReferenceKey(runtime)
const hasHarmonicReference = computed(() =>
  isHarmonicMixCompatible(harmonicReferenceKey.value, harmonicReferenceKey.value)
)
const emit = defineEmits<{
  (event: 'close'): void
  (event: 'empty-recycle-bin'): void
  (event: 'cleanup-netease-orphans'): void
}>()
</script>

<template>
  <SongListPaneChrome
    v-model:query="searchQuery"
    :title="title"
    :pane="pane"
    :class="{ 'songs-pane-header--set': playlistNode?.type === 'setList' }"
    @close="emit('close')"
  >
    <template #title-actions>
      <SetAutoOrderButton
        v-if="playlistNode?.type === 'setList'"
        :pane="pane"
        :playlist-uuid="playlistNode.uuid"
        :playlist-name="playlistNode.dirName"
      />
      <SetHealthButton
        v-if="playlistNode?.type === 'setList'"
        :key="[runtime.libraryTree.uuid, pane, playlistNode.uuid].join('/')"
        :pane="pane"
        :playlist-uuid="playlistNode.uuid"
        :playlist-name="playlistNode.dirName"
      />
      <PioneerHistorySetAction
        v-if="historySource"
        :key="paneState.songListUUID"
        :source="historySource"
        :disabled="paneState.totalSongCount === 0"
      />
    </template>
    <span v-if="props.neteaseSummaryText" class="songs-pane-header__netease-summary">{{
      props.neteaseSummaryText
    }}</span>
    <bubbleBoxTrigger
      v-if="(props.neteaseOrphanCount || 0) > 0"
      tag="span"
      :title="t('netease.orphanHint')"
    >
      <button
        class="songs-pane-header__button songs-pane-header__button--text"
        type="button"
        :disabled="props.neteaseOrphanBusy"
        :aria-busy="props.neteaseOrphanBusy"
        @click.stop="emit('cleanup-netease-orphans')"
      >
        {{ t('netease.orphanGroup') }} ({{ props.neteaseOrphanCount }})
      </button>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="showEmptyRecycleBinButton"
      tag="button"
      class="songs-pane-header__button"
      type="button"
      :title="t('recycleBin.emptyRecycleBin')"
      :aria-label="t('recycleBin.emptyRecycleBin')"
      @click.stop="emit('empty-recycle-bin')"
    >
      <EmptyRecycleBinIcon />
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="runtime.mainWindowBrowseMode !== 'browser'"
      class="songs-pane-header__key-filter"
      :title="
        hasHarmonicReference
          ? t('tracks.compatibleKeyOnlyHint')
          : t('tracks.compatibleKeyNeedsReference')
      "
      @click.stop
      @keydown.stop
    >
      <singleCheckbox
        v-model="compatibleKeyOnly"
        :aria-label="t('tracks.compatibleKeyOnly')"
        :disabled="!compatibleKeyOnly && !hasHarmonicReference"
      >
        <span class="songs-pane-header__label-full">{{ t('tracks.compatibleKeyOnly') }}</span>
        <span class="songs-pane-header__label-compact">{{
          t('tracks.compatibleKeyOnlyCompact')
        }}</span>
        <span class="songs-pane-header__label-key">{{ t('playlist.transition.labels.key') }}</span>
      </singleCheckbox>
    </bubbleBoxTrigger>
  </SongListPaneChrome>
</template>
<style scoped lang="scss" src="./SongListPaneChrome.scss"></style>
