<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import DialogActionFooter from './DialogActionFooter.vue'

const props = defineProps<{
  batchId: string
  context: string
  done: number
  running: number
  pending: number
}>()
const emit = defineEmits<{ decide: [batchId: string, action: 'resume' | 'cancel'] }>()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const decide = (action: 'resume' | 'cancel') =>
  closeWithAnimation(() => emit('decide', props.batchId, action))

const shell = useTemplateRef<HTMLElement>('shell')
const { titleId, keepTabInDialog } = useScopedDialogFocus(shell)
useConfirmDialogPresence()

const contextLabels: Record<string, string> = {
  importSongs: 'tracks.importTracks',
  recycleDuplicatesOnImport: 'tracks.recyclingDuplicates',
  exportSongs: 'tracks.exportTracks',
  exportSongList: 'errors.exportPlaylist',
  moveSongs: 'tracks.movingTracks',
  copySongs: 'tracks.copyingTracks',
  mixtapeCopyToVault: 'tracks.copyingTracks',
  emptyDir: 'errors.emptyFolder',
  delSongs: 'tracks.deleteTracks',
  recycleMove: 'recycleBin.moveToRecycleBin'
}
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-describedby="`${titleId}-details`"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
    >
      <div :id="titleId" class="title dialog-title dialog-header">
        {{ t('errors.diskFullTitle') }}
      </div>
      <div :id="`${titleId}-details`" class="content">
        <strong v-if="contextLabels[context]">{{ t(contextLabels[context]) }}</strong>
        <div style="margin-top: 6px">
          {{ t('errors.diskFullInterruptedHint', { done, pending: pending + running }) }}
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('common.retry')"
        :cancel-label="t('common.skip')"
        hide-shortcuts
        @confirm="decide('resume')"
        @cancel="decide('cancel')"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 520px;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.content {
  padding: 20px;
  font-size: 13px;
  color: var(--text);
}
</style>
