<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from '@renderer/composables/useI18n'
import type { CloudSyncSummary } from 'src/types/cloudSync'
import { fingerprintModeLabel } from '@renderer/utils/fingerprintUi'
import SummaryDialogFrame from './SummaryDialogFrame.vue'

const props = defineProps<{ summary: CloudSyncSummary | null }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const added = (before?: number, after?: number) =>
  before == null || after == null ? undefined : Math.max(0, after - before)

const sections = computed(() => {
  const s = props.summary
  return [
    {
      title: t('cloudSync.audioFingerprintCount'),
      skipped: false,
      issue: s?.fingerprintIssue,
      uploadUnconfirmed: s?.uploadUnconfirmed,
      mode: s?.fingerprintMode,
      verified: s?.verifiedHashMatched,
      metrics: [
        { label: t('cloudSync.uploadedNew'), value: s?.addedToServerCount },
        { label: t('cloudSync.pulledNew'), value: s?.pulledToClientCount }
      ],
      totals: [
        {
          label: t('cloudSync.clientCount'),
          before: s?.clientInitialCount,
          after: s?.totalClientCountAfter
        },
        {
          label: t('cloudSync.serverCount'),
          before: s?.serverInitialCount,
          after: s?.totalServerCountAfter
        }
      ]
    },
    {
      title: t('cloudSync.curatedArtistCount'),
      skipped: s?.curatedArtistSkippedUnsupported,
      issue: s?.curatedArtistIssue,
      metrics: [
        {
          label: t('cloudSync.curatedArtistUploadedNew'),
          value: added(s?.curatedArtistServerInitialCount, s?.curatedArtistServerCountAfter)
        },
        {
          label: t('cloudSync.curatedArtistPulledNew'),
          value: added(s?.curatedArtistClientInitialCount, s?.curatedArtistClientCountAfter)
        }
      ],
      totals: [
        {
          label: t('cloudSync.clientCount'),
          before: s?.curatedArtistClientInitialCount,
          after: s?.curatedArtistClientCountAfter
        },
        {
          label: t('cloudSync.serverCount'),
          before: s?.curatedArtistServerInitialCount,
          after: s?.curatedArtistServerCountAfter
        }
      ]
    }
  ]
})
</script>

<template>
  <SummaryDialogFrame
    :title="t(summary?.partial ? 'cloudSync.syncPartial' : 'cloudSync.syncCompleted')"
    @close="emit('close')"
  >
    <section v-for="section in sections" :key="section.title">
      <h2>{{ section.title }}</h2>
      <p v-if="section.mode" class="section-note">
        {{ t('fingerprints.backupMode', { mode: fingerprintModeLabel(section.mode) }) }}
      </p>
      <p v-if="section.issue" class="warning selectable">{{ t(section.issue) }}</p>
      <p v-if="section.uploadUnconfirmed" class="warning selectable">
        {{ t('cloudSync.uploadUnconfirmed') }}
      </p>
      <p v-if="section.skipped">{{ t('cloudSync.curatedArtistSkippedUnsupported') }}</p>
      <template v-else-if="section.metrics.some((metric) => metric.value !== undefined)">
        <dl class="metrics">
          <div v-for="metric in section.metrics" :key="metric.label">
            <dt>{{ metric.label }}</dt>
            <dd :class="{ positive: (metric.value ?? 0) > 0 }">{{ metric.value ?? '—' }}</dd>
          </div>
        </dl>
        <dl class="totals">
          <div v-for="row in section.totals" :key="row.label">
            <dt>{{ row.label }}</dt>
            <dd>{{ row.before ?? '—' }} → {{ row.after ?? '—' }}</dd>
          </div>
        </dl>
        <p v-if="section.verified" class="section-note">{{ t('cloudSync.inSyncWithServer') }}</p>
      </template>
    </section>
  </SummaryDialogFrame>
</template>

<style scoped>
section {
  color: var(--text);
  font-size: 13px;
}
section + section {
  border-top: 1px solid var(--border);
  margin-top: 16px;
  padding-top: 16px;
}
h2 {
  font-size: 14px;
  margin: 0 0 10px;
}
dl,
dd,
p {
  margin: 0;
}
dd {
  font-variant-numeric: tabular-nums;
}
dt,
p {
  color: var(--text-weak);
}
.metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.metrics div {
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px 10px;
}
.metrics dd {
  font-size: 18px;
  font-weight: 600;
}
.warning,
.section-note {
  margin-bottom: 8px;
}
.warning {
  color: var(--warning-text);
}
.positive {
  color: var(--success-text);
}
.totals {
  margin-top: 8px;
}
.totals div {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px;
  padding: 3px 0;
}
.totals dd {
  text-align: end;
}
</style>
