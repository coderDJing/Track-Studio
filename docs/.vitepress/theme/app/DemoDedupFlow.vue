<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData } from 'vitepress'
import ConfirmDialog from '@renderer/components/confirmDialog.vue'
import { t } from '@renderer/utils/translate'
import sessions from './studioSessions.json'

const { isDark, localeIndex } = useData()
const phase = ref<'confirm' | 'done' | 'closed'>('confirm')
// 桌面端用整张 Dance Selections 歌单和一份额外的音频副本验证此流程。
const result = computed(() => [
  t('playlist.deduplicateScannedCount', { n: sessions.length + 1 }),
  t('playlist.deduplicateRemovedCount', { n: 1 }),
  t('playlist.deduplicateModeUsed', { mode: t('fingerprints.modePCM') })
])
</script>

<template>
  <div
    class="frkb-app frkb-app--dialog-host dedup-demo"
    :class="isDark ? 'theme-dark' : 'theme-light'"
  >
    <ConfirmDialog
      v-if="phase === 'confirm'"
      :title="t('playlist.deduplicateConfirmTitle')"
      :content="[t('playlist.deduplicateConfirm')]"
      @confirm="phase = 'done'"
      @cancel="phase = 'closed'"
    />
    <ConfirmDialog
      v-else-if="phase === 'done'"
      :title="t('playlist.deduplicateFinished')"
      :content="result"
      :confirm-show="false"
      @cancel="phase = 'closed'"
    />
    <button v-else type="button" class="dedup-replay" @click="phase = 'confirm'">
      {{ localeIndex === 'en' ? 'Try deduplication again' : '重新体验去重' }}
    </button>
  </div>
</template>

<style scoped>
.dedup-demo {
  display: grid;
  place-items: center;
}
.dedup-replay {
  padding: 8px 14px;
  border: 1px solid var(--rule);
  border-radius: 4px;
  color: var(--ink);
}
</style>
