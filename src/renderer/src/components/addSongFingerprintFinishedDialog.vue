<script setup lang="ts">
import { computed } from 'vue'
import { fingerprintModeLabel } from '@renderer/utils/fingerprintUi'
import { t } from '@renderer/utils/translate'
import SummaryDialogFrame from './SummaryDialogFrame.vue'

import type { FingerprintSummary } from '@shared/fingerprints'

const props = defineProps<{ summary: FingerprintSummary }>()
const totalIssues = computed(
  () =>
    props.summary.scanFailedCount + props.summary.skippedCount + props.summary.analyzeFailedCount
)
const issueLabels = {
  scan: 'fingerprints.scanIssue',
  eligibility: 'fingerprints.skippedIssue',
  analysis: 'fingerprints.analysisIssue'
} as const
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
          {{ t('import.scannedTracks', { count: summary.scannedCount }) }}
        </div>
        <div class="chips">
          <div class="chip" :class="{ success: summary.fingerprintAddedCount > 0 }">
            <div class="num">{{ summary.fingerprintAddedCount }}</div>
            <div class="cap">{{ t('import.newFingerprints') }}</div>
          </div>
          <div class="chip">
            <div class="num">{{ summary.duplicatesRemovedCount }}</div>
            <div class="cap">{{ t('fingerprints.duplicatesInSelection') }}</div>
          </div>
          <div class="chip">
            <div class="num">{{ summary.fingerprintAlreadyExistingCount }}</div>
            <div class="cap">{{ t('fingerprints.alreadyInLibrary') }}</div>
          </div>
          <div class="chip" :class="{ danger: summary.analyzeFailedCount > 0 }">
            <div class="num">{{ summary.analyzeFailedCount }}</div>
            <div class="cap">{{ t('import.analysisFailed') }}</div>
          </div>
          <div v-if="summary.skippedCount" class="chip">
            <div class="num">{{ summary.skippedCount }}</div>
            <div class="cap">{{ t('fingerprints.skippedIssue') }}</div>
          </div>
          <div v-if="summary.scanFailedCount" class="chip danger">
            <div class="num">{{ summary.scanFailedCount }}</div>
            <div class="cap">{{ t('fingerprints.scanIssue') }}</div>
          </div>
        </div>
      </div>
      <div class="section">
        <div class="section-title">{{ t('import.totalFingerprints') }}</div>
        <div class="section-body">
          <span class="count-pair">
            <span class="count-text">{{ summary.fingerprintTotalBefore }}</span>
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
            <span class="count-text">{{ summary.fingerprintTotalAfter }}</span>
          </span>
          <span>
            {{ t('cloudSync.duration') }} · {{ formatDurationSec(summary.durationMs) }}
            {{ t('player.seconds') }}
          </span>
        </div>
      </div>
      <p class="summary-note">
        {{ t('fingerprints.backupMode', { mode: fingerprintModeLabel(summary.fingerprintMode) }) }}
      </p>
      <details v-if="summary.issues.length" class="fingerprint-issues">
        <summary>{{ t('fingerprints.issueDetails', { count: totalIssues }) }}</summary>
        <p v-if="summary.issues.length < totalIssues" class="summary-note">
          {{ t('fingerprints.issuePreview', { count: summary.issues.length }) }}
        </p>
        <ul class="selectable">
          <li v-for="(issue, index) in summary.issues" :key="index">
            <strong>{{ t(issueLabels[issue.stage]) }}</strong>
            <div>{{ issue.path }}</div>
            <div v-if="issue.reason" class="summary-note">{{ issue.reason }}</div>
          </li>
        </ul>
      </details>
    </div>
  </SummaryDialogFrame>
</template>

<style scoped src="../styles/importSummary.scss"></style>

<style scoped>
.summary-note {
  color: var(--text-weak);
  font-size: 12px;
}
.fingerprint-issues {
  border-top: 1px solid var(--border);
  padding-top: 10px;
}
.fingerprint-issues summary {
  cursor: pointer;
}
.fingerprint-issues summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.fingerprint-issues ul {
  padding-inline-start: 20px;
}
.fingerprint-issues li {
  margin: 8px 0;
}
</style>
