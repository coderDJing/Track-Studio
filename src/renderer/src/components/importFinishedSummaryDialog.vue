<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@renderer/utils/translate'
import SummaryDialogFrame from './SummaryDialogFrame.vue'

import type { ImportSummary } from './importFinishedSummaryDialog'

const props = defineProps<{ summary: ImportSummary | null }>()
const emits = defineEmits(['close'])

const formatDurationSec = (ms: number) => {
  const seconds = ms / 1000
  if (seconds >= 10) return String(Math.round(seconds))
  return String(Math.round(seconds * 10) / 10)
}

const hasFingerprintSection = computed(() => {
  return !!props.summary && props.summary.isPushSongFingerprintLibrary === true
})

const showOverviewSection = computed(() => {
  if (!props.summary) return false
  return props.summary.hideOverviewSection !== true
})
</script>

<template>
  <SummaryDialogFrame :title="t('import.completed')" @close="emits('close')">
    <div class="stats">
      <div v-if="showOverviewSection" class="section">
        <div class="section-title">{{ t('import.overview') }}</div>
        <div class="chips">
          <div class="chip">
            <div class="num">{{ summary?.importedToPlaylistCount || 0 }}</div>
            <div class="cap">{{ t('import.importedToPlaylist') }}</div>
          </div>
          <div class="chip">
            <div class="num">{{ summary?.duplicatesRemovedCount || 0 }}</div>
            <div class="cap">{{ t('import.removedSkippedDuplicates') }}</div>
          </div>
          <div class="chip" :class="{ danger: (summary?.analyzeFailedCount || 0) > 0 }">
            <div class="num">{{ summary?.analyzeFailedCount || 0 }}</div>
            <div class="cap">{{ t('import.analysisFailed') }}</div>
          </div>
          <div class="chip">
            <div class="num">{{ formatDurationSec(summary?.durationMs || 0) }}</div>
            <div class="cap">{{ t('cloudSync.duration') }} ({{ t('player.seconds') }})</div>
          </div>
        </div>
      </div>
      <div v-if="summary?.transferFailedCount || summary?.transferSkippedCount" class="section">
        <div class="section-title">{{ t('import.transferIssues') }}</div>
        <div v-if="summary.transferFailedCount">
          {{ t('import.transferFailed', { count: summary.transferFailedCount }) }}
        </div>
        <div v-if="summary.transferSkippedCount">
          {{ t('import.transferSkipped', { count: summary.transferSkippedCount }) }}
        </div>
        <details v-if="summary.transferFailures?.length" class="transfer-failures">
          <summary>{{ t('import.failedFiles') }}</summary>
          <ul class="selectable">
            <li v-for="failure in summary.transferFailures" :key="failure.path">
              {{ failure.path }} — {{ failure.reason }}
            </li>
          </ul>
        </details>
      </div>
      <div v-if="hasFingerprintSection" class="section">
        <div class="section-title">{{ t('import.fingerprintChanges') }}</div>
        <div class="chips">
          <div class="chip" :class="{ success: (summary?.fingerprintAddedCount || 0) > 0 }">
            <div class="num">{{ summary?.fingerprintAddedCount || 0 }}</div>
            <div class="cap">{{ t('import.newFingerprints') }}</div>
          </div>
          <div class="chip">
            <div class="num">{{ summary?.fingerprintAlreadyExistingCount || 0 }}</div>
            <div class="cap">{{ t('import.alreadyExists') }}</div>
          </div>
        </div>
      </div>
      <div v-if="hasFingerprintSection" class="section">
        <div class="section-title">{{ t('import.totalFingerprints') }}</div>
        <div class="section-body">
          <span class="count-pair">
            <span class="count-text">{{ summary?.fingerprintTotalBefore || 0 }}</span>
            <span class="arrow" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path
                  d="M5 12h12M13 6l6 6-6 6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                ></path>
              </svg>
            </span>
            <span class="count-text">{{ summary?.fingerprintTotalAfter || 0 }}</span>
          </span>
        </div>
      </div>
    </div>
  </SummaryDialogFrame>
</template>

<style scoped src="../styles/importSummary.scss"></style>
