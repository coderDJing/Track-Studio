<script setup lang="ts">
import { ref } from 'vue'
import ConfirmDialog from './confirmDialog.vue'
import singleCheckbox from './singleCheckbox.vue'
import { t } from '@renderer/utils/translate'

const props = withDefaults(
  defineProps<{
    title: string
    count: number
    downloadedCount: number
    headingKey?: string
    messageKey?: string
    downloadedCountKey?: string
    confirmCallback: (choice: { alsoDeleteLocal: boolean; remember: boolean }) => void
    cancelCallback: () => void
  }>(),
  {
    headingKey: 'netease.removeFromPlaylist',
    messageKey: 'netease.removeFromPlaylistConfirmOnly',
    downloadedCountKey: 'netease.removeFromPlaylistDownloadedCount'
  }
)
const alsoDeleteLocal = ref(false)
const rememberChoice = ref(false)
</script>

<template>
  <ConfirmDialog
    :title="t(headingKey)"
    :confirm-text="t(headingKey)"
    destructive
    :inner-width="440"
    :content="[t(messageKey, { title, count }), t(downloadedCountKey, { count: downloadedCount })]"
    @confirm="props.confirmCallback({ alsoDeleteLocal, remember: rememberChoice })"
    @cancel="props.cancelCallback()"
  >
    <div class="options">
      <singleCheckbox v-model="alsoDeleteLocal">
        {{ t('netease.removeFromPlaylistAlsoDeleteLocal') }}
      </singleCheckbox>
      <singleCheckbox v-model="rememberChoice">
        {{ t('netease.removeFromPlaylistRememberChoice') }}
      </singleCheckbox>
    </div>
  </ConfirmDialog>
</template>

<style scoped>
.options {
  display: grid;
  gap: 10px;
  margin-top: 12px;
}
</style>
