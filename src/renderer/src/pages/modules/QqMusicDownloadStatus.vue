<script setup lang="ts">
import { computed, ref } from 'vue'
import type { QqDownloadIssue, QqLocalAudio } from '@shared/qqMusic'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  status: QqDownloadIssue | 'queued' | 'pending' | 'downloaded'
  audio?: QqLocalAudio
}>()
const anchor = ref<HTMLElement | null>(null)
const label = computed(() => {
  if (props.status === 'downloaded') {
    if (!props.audio) return t('qqMusic.downloadState.downloaded')
    const format = props.audio.format.toUpperCase()
    const quality = props.audio.bitrate ? `${format} ${props.audio.bitrate} kbps` : format
    return t('qqMusic.downloadedQuality', { quality })
  }
  return t(`qqMusic.downloadState.${props.status}`)
})
const hasHint = computed(() => !['queued', 'pending', 'downloaded'].includes(props.status))
const hint = computed(() =>
  hasHint.value ? t(`qqMusic.downloadHint.${props.status}`) : label.value
)
</script>

<template>
  <span ref="anchor" class="qq-download-state" :data-state="status">
    {{ label }}
    <bubbleBox :dom="anchor" :title="hint" :only-when-overflow="!hasHint" />
  </span>
</template>

<style scoped>
.qq-download-state {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
  white-space: nowrap;
  color: var(--text-weak, var(--text));
  font-size: 12px;
}

.qq-download-state[data-state='downloaded'] {
  color: var(--text);
}
</style>
