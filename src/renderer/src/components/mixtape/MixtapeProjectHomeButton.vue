<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ project: string; item: string }>()
const emit = defineEmits<{ error: [message: string] }>()
const { t } = useI18n()
const pending = ref(false)
async function showProject() {
  if (pending.value || !props.project) return
  pending.value = true
  try {
    if (
      !(await window.electron.ipcRenderer.invoke('mixtape:studio-show-project', {
        playlistId: props.project,
        itemId: props.item
      }))
    )
      emit('error', t('mixtape.studio.projectUnavailable'))
  } catch (error) {
    console.error('[mixtape] could not show the project in the library', error)
    emit('error', t('mixtape.studio.projectUnavailable'))
  } finally {
    pending.value = false
  }
}
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    wrapper-tag="span"
    class="studio-show-project"
    :disabled="!project || pending"
    :aria-label="t('mixtape.studio.projectLibrary')"
    :title="t('mixtape.studio.showProject')"
    @click="showProject"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3H2v10h12V6H8L6 3zm6-2h3v3m-5 2 5-5" />
    </svg>
    <span>{{ t('mixtape.studio.projectLibrary') }}</span>
  </BubbleBoxTrigger>
</template>
<style scoped>
.studio-show-project {
  -webkit-app-region: no-drag;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-secondary);
  padding: 2px 6px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.studio-show-project:hover:not(:disabled) {
  color: var(--text);
  background: var(--hover);
}
.studio-show-project:focus-visible {
  color: var(--text);
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.studio-show-project:disabled {
  opacity: 0.45;
  cursor: default;
}
svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-linejoin: round;
  stroke-linecap: round;
}
@media (max-width: 820px) {
  .studio-show-project span {
    display: none;
  }
}
</style>
