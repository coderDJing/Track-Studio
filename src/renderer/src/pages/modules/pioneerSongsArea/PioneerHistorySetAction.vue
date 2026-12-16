<script setup lang="ts">
import { computed } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import setListIcon from '@renderer/assets/setList.svg?asset'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { PioneerUsbHistorySource } from '@renderer/utils/pioneerUsbHistory'
import { usePioneerHistoryImport } from './usePioneerHistoryImport'

const props = defineProps<{ source: PioneerUsbHistorySource; disabled: boolean }>()
const runtime = useRuntimeStore()
const { busy, message, addHistoryToSet } = usePioneerHistoryImport(runtime)
const iconStyle = { maskImage: `url("${setListIcon}")` }
const buttonTooltip = computed(() => {
  if (busy.value && !runtime.isProgressing) return t('pioneer.historyImportPreparing')
  if (busy.value || runtime.isProgressing) return t('pioneer.historyImportBusy')
  if (props.disabled) return t('pioneer.historyNoneAvailable')
  return t('library.addToSet')
})
</script>

<template>
  <div class="history-set-action">
    <bubbleBoxTrigger
      tag="button"
      type="button"
      class="songs-pane-header__button songs-pane-header__button--text history-set-button"
      wrapper-tag="span"
      :disabled="props.disabled || busy || runtime.isProgressing"
      :aria-busy="busy"
      :aria-label="t('library.addToSet')"
      :title="buttonTooltip"
      @click.stop="addHistoryToSet(props.source)"
    >
      <span class="history-set-icon" :style="iconStyle" aria-hidden="true"></span>
      <span>{{ t('library.addToSet') }}</span>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="message"
      class="history-set-status"
      role="status"
      :title="message"
      :only-when-overflow="true"
    >
      {{ message }}
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss" src="../songsArea/SongListPaneChrome.scss"></style>

<style scoped lang="scss">
.history-set-action {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: max-content;
}

.history-set-action .history-set-button {
  gap: 5px;
  color: var(--text);
  font-family: inherit;
  white-space: nowrap;

  &:disabled {
    background: transparent;
    opacity: 0.45;
    cursor: default;
  }

  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
}

.history-set-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  background-color: currentColor;
  mask-position: center;
  mask-repeat: no-repeat;
  mask-size: contain;
}

.history-set-status {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-weak);
  font-size: 12px;
}
</style>
