<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { MixtapeStudioMaster } from '@shared/mixtapeStudioMaster'
import {
  readStudioMaster,
  studioMaster,
  updateStudioMaster
} from '@renderer/composables/mixtape/mixtapeStudioMasterState'

defineProps<{ busy: boolean }>()
const emit = defineEmits<{ change: []; error: [message: string] }>()
const { t } = useI18n()
const saving = ref(false)
const options = ['autoGain', 'limiter'] as const

onMounted(async () => {
  try {
    await readStudioMaster()
  } catch (error) {
    console.error('[mixtape] could not read Studio master settings', error)
    emit('error', t('mixtape.studio.masterError'))
  }
})

async function toggle(key: keyof MixtapeStudioMaster) {
  if (!studioMaster.value || saving.value) return
  saving.value = true
  try {
    await updateStudioMaster({ [key]: !studioMaster.value[key] })
    emit('change')
  } catch (error) {
    console.error('[mixtape] could not save Studio master settings', error)
    emit('error', t('mixtape.studio.masterError'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="studio-master-controls">
    <bubbleBoxTrigger
      v-for="key in options"
      :key="key"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="studio-master-toggle"
      :data-studio-master="key"
      :disabled="busy || saving || !studioMaster"
      :aria-pressed="studioMaster?.[key] ?? false"
      :title="t('mixtape.studio.' + key + 'Hint')"
      @click="toggle(key)"
    >
      {{ t('mixtape.studio.' + key) }}
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped>
.studio-master-controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.studio-master-toggle {
  padding: 2px 6px;
  min-height: 23px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.studio-master-toggle[aria-pressed='true'] {
  background: color-mix(in srgb, var(--accent) 13%, var(--bg));
  border-color: color-mix(in srgb, var(--accent) 64%, var(--border));
  color: var(--text);
}
.studio-master-toggle:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
