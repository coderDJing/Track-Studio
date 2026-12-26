<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import type { PlaylistChoice, PlaylistOption } from './usbCleanupActions'

const props = defineProps<{ options: PlaylistOption[]; recovery: boolean; count: number }>()
const emit = defineEmits<{ finish: [choice: PlaylistChoice | null] }>()
const shell = useTemplateRef<HTMLElement>('shell')
const cancel = () => emit('finish', null)
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)
const existing = !!props.options.length && !props.recovery
const creating = ref(!existing)
const name = ref('')
const search = ref('')
const selected = ref<number>()
const visible = computed(() =>
  props.options.filter((row) =>
    row.path.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())
  )
)
const target = computed(() => visible.value.find((row) => row.id === selected.value))
const canApply = computed(() => (creating.value ? !!name.value.trim() : !!target.value))
function submit() {
  if (!canApply.value) return
  if (creating.value) emit('finish', { playlistName: name.value.trim() })
  else if (target.value)
    emit('finish', { playlistName: target.value.name, playlistId: target.value.id })
}
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog dialog-visible"
      @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
    >
      <section
        ref="shell"
        v-dialog-drag="'.dialog-title'"
        class="inner usb-target"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        @keydown.tab.capture="keepTabInDialog"
        @keydown.esc="handleEscape"
      >
        <div :id="titleId" class="dialog-title dialog-header">
          {{ t(recovery ? 'usbCleanupMedia.recover' : 'usbCleanupMedia.add') }} ·
          {{ t('usbCleanupMedia.count', { count }) }}
        </div>
        <div class="target-body">
          <div v-if="existing" class="modes">
            <button
              type="button"
              class="button"
              :aria-pressed="!creating"
              @click="creating = false"
            >
              {{ t('usbCleanupMedia.existing') }}
            </button>
            <button type="button" class="button" :aria-pressed="creating" @click="creating = true">
              {{ t('library.createPlaylist') }}
            </button>
          </div>
          <input
            v-if="creating"
            v-model="name"
            type="text"
            :placeholder="t('rekordboxDesktop.playlistNamePlaceholder')"
            :aria-label="t('rekordboxDesktop.playlistNamePlaceholder')"
            @keydown.enter.exact.stop="!$event.isComposing && submit()"
          />
          <template v-else>
            <input
              v-model="search"
              type="search"
              :placeholder="t('usbCleanupMedia.search')"
              :aria-label="t('usbCleanupMedia.search')"
            />
            <div class="playlists">
              <BubbleBoxTrigger
                v-for="row in visible"
                :key="row.id"
                tag="button"
                type="button"
                :title="row.path"
                only-when-overflow
                :aria-pressed="row.id === selected"
                @click="selected = row.id"
              >
                {{ row.path }}
              </BubbleBoxTrigger>
              <p v-if="!visible.length">{{ t('usbCleanupMedia.noMatches') }}</p>
            </div>
          </template>
        </div>
        <DialogActionFooter
          :action-label="t('common.confirm')"
          hide-shortcuts
          :action-disabled="!canApply"
          @cancel="cancel"
          @confirm="submit"
        />
      </section>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.usb-target {
  width: min(450px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  display: flex;
  flex-direction: column;
}
.target-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 8px;
  padding: 14px;
}
.modes {
  display: flex;
  gap: 4px;
}
.target-body input {
  background: var(--vscode-input-bg);
  border: 1px solid var(--vscode-input-border);
  padding: 5px 8px;
  font: inherit;
  color: var(--text);
  border-radius: 3px;
}
.playlists {
  overflow: auto;
  height: min(300px, 38vh);
  border: 1px solid var(--border);
  button {
    display: block;
    border: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    width: 100%;
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
    cursor: pointer;
    text-align: left;
    padding: 7px 9px;
    &:hover {
      background: var(--hover);
    }
  }
  p {
    padding: 8px;
    color: var(--text-weak);
  }
}
.target-body button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--accent) 24%, var(--bg-elev));
  color: var(--text-bright);
}
.target-body :focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
</style>
