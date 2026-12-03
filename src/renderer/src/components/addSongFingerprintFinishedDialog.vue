<script setup lang="ts">
import { t } from '@renderer/utils/translate'
import SummaryDialogFrame from './SummaryDialogFrame.vue'

import type { FingerprintSummary } from './addSongFingerprintFinishedDialog'

defineProps<{ summary: FingerprintSummary | null }>()
const emits = defineEmits(['close'])

const formatDurationSec = (ms: number) => {
  const seconds = ms / 1000
  if (seconds >= 10) return String(Math.round(seconds))
  return String(Math.round(seconds * 10) / 10)
}
</script>

<template>
  <SummaryDialogFrame :title="t('fingerprints.scanResult')" @close="emits('close')">
    <div class="stats">
      <div class="section">
        <div class="section-title">
          {{ t('import.scannedTracks', { count: summary?.scannedCount || 0 }) }}
        </div>
        <div class="chips">
          <div class="chip" :class="{ success: (summary?.fingerprintAddedCount || 0) > 0 }">
            <div class="num">{{ summary?.fingerprintAddedCount || 0 }}</div>
            <div class="cap">{{ t('import.newFingerprints') }}</div>
          </div>
          <div class="chip">
            <div class="num">{{ summary?.duplicatesRemovedCount || 0 }}</div>
            <div class="cap">
              {{
                t(
                  summary?.fingerprintAlreadyExistingCount === undefined
                    ? 'fingerprints.skippedDuplicates'
                    : 'fingerprints.duplicatesInSelection'
                )
              }}
            </div>
          </div>
          <div class="chip" :class="{ danger: (summary?.analyzeFailedCount || 0) > 0 }">
            <div class="num">{{ summary?.analyzeFailedCount || 0 }}</div>
            <div class="cap">{{ t('import.analysisFailed') }}</div>
          </div>
          <div v-if="summary?.fingerprintAlreadyExistingCount !== undefined" class="chip">
            <div class="num">{{ summary.fingerprintAlreadyExistingCount }}</div>
            <div class="cap">{{ t('fingerprints.alreadyInLibrary') }}</div>
          </div>
          <div v-else class="chip">
            <div class="num">{{ formatDurationSec(summary?.durationMs || 0) }}</div>
            <div class="cap">{{ t('cloudSync.duration') }} ({{ t('player.seconds') }})</div>
          </div>
        </div>
      </div>
      <div class="section">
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
          <span v-if="summary?.fingerprintAlreadyExistingCount !== undefined">
            {{ t('cloudSync.duration') }} · {{ formatDurationSec(summary.durationMs) }}
            {{ t('player.seconds') }}
          </span>
        </div>
      </div>
    </div>
  </SummaryDialogFrame>
</template>

<style scoped src="../styles/importSummary.scss"></style>
