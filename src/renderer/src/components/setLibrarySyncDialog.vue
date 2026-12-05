<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { v4 as uuidV4 } from 'uuid'
import hotkeys from 'hotkeys-js'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import SetLibrarySyncSettings from './settingDialog/SetLibrarySyncSettings.vue'

const emits = defineEmits(['cancel'])
const uuid = uuidV4()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const close = () => closeWithAnimation(() => emits('cancel'))
onMounted(() => {
  utils.setHotkeysScpoe(uuid)
  hotkeys('esc', uuid, close)
})
onUnmounted(() => utils.delHotkeysScope(uuid))
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div v-dialog-drag="'.dialog-title'" class="inner">
      <div class="title dialog-title dialog-header">{{ t('cloudSync.syncSetLibrary') }}</div>
      <OverlayScrollbarsComponent
        class="body-scroll"
        :options="{
          scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
          overflow: { x: 'hidden', y: 'scroll' }
        }"
      >
        <div class="body"><SetLibrarySyncSettings /></div>
      </OverlayScrollbarsComponent>
      <div class="dialog-footer">
        <button class="button" @click="close">
          {{ t('common.close') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.inner {
  width: 600px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 32px);
  padding: 0;
  display: flex;
  flex-direction: column;
}
.title {
  color: var(--text);
}
.body-scroll {
  min-height: 0;
}
.body {
  padding: 20px;
}
button {
  font: inherit;
}
</style>
