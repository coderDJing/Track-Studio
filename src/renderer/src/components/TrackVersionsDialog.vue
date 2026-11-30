<script setup lang="ts">
import { onMounted, onUnmounted, useId, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { TRACK_VERSION_STEM_IDS, type RelatedTrackVersion } from '@shared/trackVersions'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'

defineProps<{ versions: readonly RelatedTrackVersion[]; songName: string; playLabel: string }>()
const emit = defineEmits<{
  close: []
  open: [version: RelatedTrackVersion, autoPlay: boolean]
}>()
const headingId = useId()
const hotkeyScope = `track-versions-${headingId}`
const closeButton = useTemplateRef<HTMLButtonElement>('closeButton')
const { dialogVisible, closeWithAnimation } = useDialogTransition()

const close = () => closeWithAnimation(() => emit('close'))
const open = (version: RelatedTrackVersion, autoPlay: boolean) =>
  closeWithAnimation(() => emit('open', version, autoPlay))

const versionLabel = (version: RelatedTrackVersion) => {
  const stemId = TRACK_VERSION_STEM_IDS.find((id) => version.kind === `stem-${id}`)
  if (stemId) {
    return version.isSource
      ? t('tracks.versionStemSource')
      : t('tracks.versionStem', { stem: t(`stemSeparation.${stemId}`) })
  }
  if (version.kind === 'bpm-fix') {
    return t(version.isSource ? 'tracks.versionBpmFixSource' : 'tracks.versionBpmFixed')
  }
  if (version.isSource) {
    return t(
      version.kind === 'conversion' ? 'tracks.versionConversionSource' : 'tracks.versionSource'
    )
  }
  if (version.kind === 'conversion') return t('tracks.versionConverted')
  if (version.kind === 'edit') return t('tracks.versionEdited')
  return ''
}

onMounted(() => {
  closeButton.value?.focus()
  hotkeys('esc', hotkeyScope, close)
  utils.setHotkeysScpoe(hotkeyScope)
})
onUnmounted(() => {
  hotkeys.unbind('esc', hotkeyScope)
  utils.delHotkeysScope(hotkeyScope)
})
</script>

<template>
  <div class="dialog" :class="{ 'dialog-visible': dialogVisible }">
    <section
      v-dialog-drag="'.dialog-title'"
      class="inner versions-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="headingId"
    >
      <div :id="headingId" class="dialog-title dialog-header">{{ t('tracks.trackVersions') }}</div>
      <div class="versions-body">
        <p class="current-song">{{ songName }}</p>
        <ul class="versions-list">
          <li v-for="version in versions" :key="version.id" class="version-row">
            <div class="version-info">
              <div>{{ version.fileName }}</div>
              <div class="version-details">
                <span v-if="version.isSource || version.kind">{{ versionLabel(version) }} · </span>
                <span>{{ version.playlistName }}</span>
              </div>
            </div>
            <div class="version-actions">
              <button type="button" class="button" @click="open(version, false)">
                {{ t('tracks.versionLocate') }}
              </button>
              <button type="button" class="button" @click="open(version, true)">
                {{ t(playLabel) }}
              </button>
            </div>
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
.versions-dialog {
  width: 540px;
  display: flex;
  flex-direction: column;
}

.versions-body {
  min-height: 0;
  overflow-y: auto;
  padding: 0 20px 12px;
}

.current-song {
  margin: 8px 0 12px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.version-details {
  color: var(--text-secondary);
}

.versions-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.version-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid var(--border);
}

.version-info {
  min-width: 0;
  overflow-wrap: anywhere;
}

.version-details {
  font-size: 12px;
}

.version-actions {
  display: flex;
  flex: none;
  gap: 6px;
}
</style>
