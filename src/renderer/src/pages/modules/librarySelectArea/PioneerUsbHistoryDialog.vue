<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { getPlaylistNodeDisplayName } from '@renderer/composables/rekordboxDesktop/playlistNodeDisplayName'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { t } from '@renderer/utils/translate'
import type { IPioneerPlaylistTreeNode } from '../../../../../types/globals'

const props = defineProps<{
  sourceName: string
  sessions: IPioneerPlaylistTreeNode[]
  deleteSession: (session: IPioneerPlaylistTreeNode) => Promise<boolean>
}>()
const emit = defineEmits<{ select: [sessionId: number]; cancel: [] }>()
const runtime = useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const sessions = ref([...props.sessions])
const busy = ref(false)
const select = (id: number) => {
  if (!busy.value) closeWithAnimation(() => emit('select', id))
}
const cancel = () => {
  if (!busy.value) closeWithAnimation(() => emit('cancel'))
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)

async function openSessionMenu(event: MouseEvent, session: IPioneerPlaylistTreeNode) {
  if (busy.value) return
  const menu = await rightClickMenu({
    clickEvent: event,
    menuArr: [
      [
        {
          menuName: 'pioneer.deleteHistory',
          disabled: runtime.isProgressing,
          disabledReasonKey: runtime.isProgressing ? 'import.waitForTask' : undefined
        }
      ]
    ]
  })
  if (menu === 'cancel' || busy.value || runtime.isProgressing) return
  busy.value = true
  try {
    if (await props.deleteSession(session)) {
      sessions.value = sessions.value.filter((item) => item.id !== session.id)
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div
    class="dialog"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner history-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-busy="busy"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ t('pioneer.history') }}</div>
      <div class="history-dialog-content">
        <bubbleBoxTrigger class="history-source" :title="sourceName" :only-when-overflow="true">
          {{ sourceName }}
        </bubbleBoxTrigger>
        <p v-if="!sessions.length" class="history-empty">{{ t('pioneer.noHistory') }}</p>
        <div v-else class="history-session-list">
          <bubbleBoxTrigger
            v-for="session in sessions"
            :key="session.id"
            tag="button"
            type="button"
            class="history-session"
            :disabled="busy"
            :title="getPlaylistNodeDisplayName(session)"
            :only-when-overflow="true"
            @click="select(session.id)"
            @contextmenu.stop.prevent="openSessionMenu($event, session)"
          >
            {{ getPlaylistNodeDisplayName(session) }}
          </bubbleBoxTrigger>
        </div>
      </div>
      <div class="dialog-footer">
        <button type="button" class="button" :disabled="busy" @click="cancel">
          {{ t('common.close') }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped lang="scss">
.history-dialog {
  display: flex;
  flex-direction: column;
  width: min(380px, calc(100vw - 24px));
}

.history-dialog-content {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 12px;
}

.history-source,
.history-empty {
  color: var(--text-weak);
  font-size: 12px;
}

.history-source,
.history-session {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-empty {
  margin: 4px 0;
}

.history-session-list {
  max-height: 48vh;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.history-session {
  display: block;
  width: 100%;
  min-height: 29px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: var(--hover);
  }

  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}
</style>
