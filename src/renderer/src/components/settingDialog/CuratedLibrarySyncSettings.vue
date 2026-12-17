<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { formatAnalysisRuntimeBytes } from '@renderer/utils/analysisRuntimeDownloadUi'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { runCuratedLibrarySyncUi } from '@renderer/composables/runCuratedLibrarySyncUi'
import { useCuratedLibrarySyncStatus } from '@renderer/composables/useCuratedLibrarySyncStatus'
import type {
  CuratedLibrarySyncActivity,
  CuratedLibrarySyncConflictItem,
  CuratedLibrarySyncConflictKind,
  CuratedLibrarySyncFailureItem,
  CuratedLibrarySyncOverview
} from '../../../../shared/curatedLibrarySync'

const runtime = useRuntimeStore()
const { status: syncStatus } = useCuratedLibrarySyncStatus()
const savingSetting = ref(false)
const clearingConflicts = ref(false)
const clearingFailures = ref(false)
const actionError = ref('')
const overviewError = ref('')
let mounted = false
let overviewRevision = 0

const persistSetting = async () => {
  if (savingSetting.value) return
  const activeElement = typeof document !== 'undefined' ? document.activeElement : null
  const keepCheckboxFocus =
    typeof HTMLElement !== 'undefined' &&
    activeElement instanceof HTMLElement &&
    activeElement.id === 'setting-checkbox-curatedLibrarySync'
  const nextValue = runtime.setting.curatedLibrarySyncEnabled === true
  const previousValue = !nextValue
  savingSetting.value = true
  actionError.value = ''
  try {
    await window.electron.ipcRenderer.invoke(
      'setSetting',
      JSON.parse(JSON.stringify(runtime.setting))
    )
  } catch (error) {
    runtime.setting.curatedLibrarySyncEnabled = previousValue
    if (mounted) {
      actionError.value = error instanceof Error ? error.message : t('cloudSync.errors.syncFailed')
    }
  } finally {
    savingSetting.value = false
    if (mounted && keepCheckboxFocus && typeof document !== 'undefined') {
      await nextTick()
      if (mounted && document.activeElement === document.body) {
        document
          .getElementById('setting-checkbox-curatedLibrarySync')
          ?.focus({ preventScroll: true })
      }
    }
  }
}

const CONFLICT_KIND_KEYS: Record<CuratedLibrarySyncConflictKind, string> = {
  'file-move-lost': 'cloudSync.curatedLibrary.conflictKinds.fileMoveLost',
  'file-rename-lost': 'cloudSync.curatedLibrary.conflictKinds.fileRenameLost',
  'file-content-lost': 'cloudSync.curatedLibrary.conflictKinds.fileContentLost',
  'file-delete-lost': 'cloudSync.curatedLibrary.conflictKinds.fileDeleteLost',
  'file-undelete-lost': 'cloudSync.curatedLibrary.conflictKinds.fileUndeleteLost',
  'file-order-lost': 'cloudSync.curatedLibrary.conflictKinds.fileOrderLost',
  'node-change-lost': 'cloudSync.curatedLibrary.conflictKinds.nodeChangeLost',
  'node-delete-lost': 'cloudSync.curatedLibrary.conflictKinds.nodeDeleteLost'
}

const emptyActivity = (): CuratedLibrarySyncActivity => ({
  running: false,
  phase: 'idle',
  now: 0,
  total: 0
})

const emptyOverview = (): CuratedLibrarySyncOverview => ({
  liveConnected: false,
  snapshotReady: false,
  revision: 0,
  fileCount: 0,
  quotaUsedBytes: 0,
  quotaBytes: 0,
  conflicts: [],
  failures: [],
  activity: emptyActivity()
})

const overview = ref<CuratedLibrarySyncOverview>(emptyOverview())
const MAX_VISIBLE_FAILURES = 8
let liveTimer: ReturnType<typeof setInterval> | null = null
let enabledRefreshTimer: number | ReturnType<typeof setTimeout> | null = null

const enabledModel = computed<boolean>({
  get: () => runtime.setting.curatedLibrarySyncEnabled === true,
  set: (value) => {
    runtime.setting.curatedLibrarySyncEnabled = value === true
  }
})

const quotaPercent = computed(() => {
  const limit = overview.value.quotaBytes
  if (limit <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((overview.value.quotaUsedBytes / limit) * 100)))
})

const quotaNearFull = computed(() => overview.value.quotaBytes > 0 && quotaPercent.value >= 90)

const visibleFailures = computed(() => overview.value.failures.slice(0, MAX_VISIBLE_FAILURES))

const extraFailureCount = computed(() =>
  Math.max(0, overview.value.failures.length - visibleFailures.value.length)
)

const activity = computed(() => syncStatus.value || overview.value.activity || emptyActivity())

const activityVisible = computed(
  () => activity.value.running === true && activity.value.phase !== 'idle'
)

const activityPercent = computed(() => {
  const total = activity.value.total
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((activity.value.now / total) * 100)))
})

const activityText = computed(() => {
  const { phase, now, total } = activity.value
  if (phase === 'downloading') {
    return t('cloudSync.curatedLibrary.activityDownloading', { now, total })
  }
  if (phase === 'uploading') {
    return t('cloudSync.curatedLibrary.activityUploading', { now, total })
  }
  if (phase === 'waiting-first-snapshot') {
    return t('cloudSync.curatedLibrary.activityWaitingFirstSnapshot')
  }
  if (phase === 'scanning' || phase === 'applying') {
    return t('cloudSync.curatedLibrary.activityApplying')
  }
  return ''
})

const showFirstSnapshotHint = computed(
  () => activityVisible.value && overview.value.snapshotReady !== true
)

const LIVE_POLL_RUNNING_MS = 1000
const LIVE_POLL_IDLE_MS = 15_000
let overviewRefreshing = false
let pendingOverviewRefresh = false
let pendingIncludeRemote = false

const refreshOverview = async (options?: { includeRemote?: boolean }) => {
  const includeRemote = options?.includeRemote !== false
  if (overviewRefreshing) {
    pendingOverviewRefresh = true
    if (includeRemote) pendingIncludeRemote = true
    return
  }
  overviewRefreshing = true
  let nextIncludeRemote = includeRemote
  try {
    do {
      pendingOverviewRefresh = false
      const revision = ++overviewRevision
      try {
        const next = (await window.electron.ipcRenderer.invoke('curatedLibrarySync/getOverview', {
          includeRemote: nextIncludeRemote
        })) as CuratedLibrarySyncOverview | undefined
        if (!mounted || revision !== overviewRevision || !next) return
        overviewError.value = ''
        overview.value = {
          ...next,
          activity: next.activity || emptyActivity()
        }
      } catch (error) {
        if (!mounted || revision !== overviewRevision) return
        overviewError.value =
          error instanceof Error && error.message
            ? error.message
            : t('cloudSync.errors.cannotConnect')
      }
      nextIncludeRemote = pendingIncludeRemote
      pendingIncludeRemote = false
    } while (pendingOverviewRefresh && mounted)
  } finally {
    overviewRefreshing = false
  }
}

watch(
  () => runtime.setting.curatedLibrarySyncEnabled,
  () => {
    if (enabledRefreshTimer != null) clearTimeout(enabledRefreshTimer)
    enabledRefreshTimer = window.setTimeout(() => {
      enabledRefreshTimer = null
      void refreshOverview({ includeRemote: true })
    }, 400)
    scheduleLivePoll()
  }
)

watch(
  () => syncStatus.value.running,
  (running, previous) => {
    if (previous && !running) {
      void refreshOverview({ includeRemote: true })
    }
    scheduleLivePoll()
  }
)

const retryDisabledHint = computed(() => {
  if (!enabledModel.value) return t('cloudSync.curatedLibrary.errors.notEnabled')
  if (syncStatus.value.running) return t('cloudSync.errors.syncInProgress')
  return ''
})

const retryFailures = async () => {
  if (!enabledModel.value || syncStatus.value.running) return
  actionError.value = ''
  try {
    await runCuratedLibrarySyncUi({ trigger: 'manual' })
  } catch (error) {
    if (mounted) {
      actionError.value =
        error instanceof Error ? error.message : t('cloudSync.curatedLibrary.syncFailed')
    }
  } finally {
    if (mounted) await refreshOverview()
  }
}

const conflictLine = (item: CuratedLibrarySyncConflictItem) => {
  const kind = t(CONFLICT_KIND_KEYS[item.kind])
  if (item.otherName) {
    return t('cloudSync.curatedLibrary.conflictLineNamed', {
      kind,
      name: item.name,
      otherName: item.otherName
    })
  }
  return t('cloudSync.curatedLibrary.conflictLine', { kind, name: item.name })
}

const showConflicts = async () => {
  const items = overview.value.conflicts
  if (items.length === 0) return
  await confirm({
    title: t('cloudSync.curatedLibrary.conflictsTitle'),
    content: items.map((item) => conflictLine(item)),
    confirmShow: false,
    innerHeight: 320
  })
}

const clearConflicts = async () => {
  if (clearingConflicts.value) return
  clearingConflicts.value = true
  actionError.value = ''
  try {
    await window.electron.ipcRenderer.invoke('curatedLibrarySync/clearConflicts')
    if (mounted) await refreshOverview()
  } catch (error) {
    if (mounted) {
      actionError.value = error instanceof Error ? error.message : t('cloudSync.errors.syncFailed')
    }
  } finally {
    clearingConflicts.value = false
  }
}

const clearFailures = async () => {
  if (clearingFailures.value) return
  clearingFailures.value = true
  actionError.value = ''
  try {
    await window.electron.ipcRenderer.invoke('curatedLibrarySync/clearFailures')
    if (mounted) await refreshOverview()
  } catch (error) {
    if (mounted) {
      actionError.value = error instanceof Error ? error.message : t('cloudSync.errors.syncFailed')
    }
  } finally {
    clearingFailures.value = false
  }
}

const failureText = (item: CuratedLibrarySyncFailureItem) => {
  const direction =
    item.direction === 'upload'
      ? t('cloudSync.curatedLibrary.uploadFailed')
      : t('cloudSync.curatedLibrary.downloadFailed')
  return `${direction} · ${t(item.errorKey)}`
}

defineExpose({ refreshOverview })

const handleNotice = () => {
  void refreshOverview({ includeRemote: true })
}

const scheduleLivePoll = () => {
  if (liveTimer != null) {
    clearInterval(liveTimer)
    liveTimer = null
  }
  if (!mounted || (!enabledModel.value && !syncStatus.value.running)) return
  const intervalMs = syncStatus.value.running ? LIVE_POLL_RUNNING_MS : LIVE_POLL_IDLE_MS
  liveTimer = setInterval(() => {
    if (!mounted || (!enabledModel.value && !syncStatus.value.running)) return
    void refreshOverview({ includeRemote: false })
  }, intervalMs)
}

onMounted(() => {
  mounted = true
  window.electron.ipcRenderer.on('curatedLibrarySync/notice', handleNotice)
  void refreshOverview({ includeRemote: true })
  scheduleLivePoll()
})

onBeforeUnmount(() => {
  mounted = false
  overviewRevision += 1
  window.electron.ipcRenderer.removeListener('curatedLibrarySync/notice', handleNotice)
  if (liveTimer != null) {
    clearInterval(liveTimer)
    liveTimer = null
  }
  if (enabledRefreshTimer != null) {
    clearTimeout(enabledRefreshTimer)
    enabledRefreshTimer = null
  }
})
</script>

<template>
  <div class="curated-sync">
    <label class="setting-block" for="setting-checkbox-curatedLibrarySync">
      {{ t('cloudSync.curatedLibrary.enabled') }}
    </label>
    <div class="setting-control">
      <singleCheckbox
        id="setting-checkbox-curatedLibrarySync"
        v-model="enabledModel"
        :disabled="savingSetting"
        @change="persistSetting()"
      />
      <div v-if="actionError || overviewError" class="status-value warn" role="alert">
        {{ actionError || overviewError }}
      </div>
      <div class="setting-hint">{{ t('cloudSync.curatedLibrary.enabledHint') }}</div>
      <div class="setting-hint">{{ t('cloudSync.curatedLibrary.scopeHint') }}</div>
    </div>

    <div class="setting-block">{{ t('cloudSync.curatedLibrary.liveStatus') }}</div>
    <div class="setting-control">
      <div class="status-value" :class="{ on: overview.liveConnected }">
        {{
          overview.liveConnected
            ? t('cloudSync.curatedLibrary.liveConnected')
            : t('cloudSync.curatedLibrary.liveDisconnected')
        }}
      </div>
      <div class="setting-hint">{{ t('cloudSync.curatedLibrary.liveHint') }}</div>
    </div>

    <template v-if="activityVisible || syncStatus.terminalStatus !== 'idle'">
      <div class="setting-block">{{ t('cloudSync.curatedLibrary.activityTitle') }}</div>
      <div class="setting-control">
        <div v-if="activityVisible" class="status-value on">{{ activityText }}</div>
        <div v-else-if="syncStatus.terminalStatus === 'success'" class="status-value on">
          {{ t('cloudSync.curatedLibrary.syncSuccess') }}
        </div>
        <div v-else-if="syncStatus.terminalStatus === 'up_to_date'" class="status-value on">
          {{ t('cloudSync.curatedLibrary.alreadyLatest') }}
        </div>
        <div v-else-if="syncStatus.terminalStatus === 'failed'" class="status-value warn">
          {{ t('cloudSync.curatedLibrary.syncFailed') }}
        </div>
        <div v-else-if="syncStatus.terminalStatus === 'cancelled'" class="status-value warn">
          {{ t('cloudSync.curatedLibrary.syncCancelled') }}
        </div>
        <div v-if="activityVisible && activity.total > 0" class="quota-bar">
          <div class="quota-bar-fill" :style="{ width: `${activityPercent}%` }" />
        </div>
        <div v-if="showFirstSnapshotHint" class="setting-hint">
          {{ t('cloudSync.curatedLibrary.activityFirstSnapshotHint') }}
        </div>
      </div>
    </template>

    <div class="setting-block">{{ t('cloudSync.curatedLibrary.quota') }}</div>
    <div class="setting-control">
      <div class="status-value" :class="{ warn: quotaNearFull }">
        {{
          overview.quotaBytes > 0
            ? t('cloudSync.curatedLibrary.quotaValue', {
                used: formatAnalysisRuntimeBytes(overview.quotaUsedBytes),
                limit: formatAnalysisRuntimeBytes(overview.quotaBytes),
                count: overview.fileCount
              })
            : t('cloudSync.curatedLibrary.quotaUnknown', {
                used: formatAnalysisRuntimeBytes(overview.quotaUsedBytes)
              })
        }}
      </div>
      <div v-if="overview.quotaBytes > 0" class="quota-bar" :class="{ warn: quotaNearFull }">
        <div class="quota-bar-fill" :style="{ width: `${quotaPercent}%` }" />
      </div>
      <div v-if="quotaNearFull" class="setting-hint warn-hint">
        {{ t('cloudSync.curatedLibrary.quotaNearFull') }}
      </div>
    </div>

    <template v-if="overview.conflicts.length > 0">
      <div class="setting-block">{{ t('cloudSync.curatedLibrary.conflictsTitle') }}</div>
      <div class="setting-control">
        <div class="status-value warn">
          {{ t('cloudSync.curatedLibrary.conflictsCount', { count: overview.conflicts.length }) }}
        </div>
        <div class="buttonRow">
          <button type="button" class="button settings-inline-button" @click="void showConflicts()">
            {{ t('cloudSync.curatedLibrary.viewConflicts') }}
          </button>
          <button
            type="button"
            class="button settings-inline-button"
            :disabled="clearingConflicts"
            @click="void clearConflicts()"
          >
            {{ t('cloudSync.curatedLibrary.clearConflicts') }}
          </button>
        </div>
      </div>
    </template>

    <template v-if="overview.failures.length > 0">
      <div class="setting-block">{{ t('cloudSync.curatedLibrary.failuresTitle') }}</div>
      <div class="setting-control">
        <div class="status-value warn">{{ overview.failures.length }}</div>
        <div class="failure-list">
          <div
            v-for="(item, index) in visibleFailures"
            :key="`${item.atMs}-${item.name}-${index}`"
            class="failure-row"
          >
            <bubbleBoxTrigger tag="div" class="failure-name" :title="item.name" only-when-overflow>
              {{ item.name }}
            </bubbleBoxTrigger>
            <bubbleBoxTrigger
              tag="div"
              class="failure-meta"
              :title="failureText(item)"
              only-when-overflow
            >
              {{ failureText(item) }}
            </bubbleBoxTrigger>
          </div>
        </div>
        <div v-if="extraFailureCount > 0" class="setting-hint">
          {{ t('cloudSync.curatedLibrary.failuresMore', { count: extraFailureCount }) }}
        </div>
        <div class="buttonRow">
          <bubbleBoxTrigger tag="span" class="button-anchor" :title="retryDisabledHint">
            <button
              type="button"
              class="button settings-inline-button"
              :disabled="!enabledModel || syncStatus.running"
              @click="void retryFailures()"
            >
              {{ t('cloudSync.curatedLibrary.retryAll') }}
            </button>
          </bubbleBoxTrigger>
          <button
            type="button"
            class="button settings-inline-button"
            :disabled="clearingFailures"
            @click="void clearFailures()"
          >
            {{ t('cloudSync.curatedLibrary.clearFailures') }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style lang="scss" scoped>
.curated-sync {
  display: flex;
  flex-direction: column;
}

.setting-block {
  margin-top: 18px;
  font-size: 13px;
  color: var(--text);
  text-align: left;
  line-height: 1.4;
}

.setting-block:first-child {
  margin-top: 18px;
}

label.setting-block {
  display: block;
  user-select: none;
}

.setting-control {
  margin-top: 10px;
  max-width: 100%;
}

.setting-hint {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 8px;
  line-height: 1.5;
  text-align: left;
}

.buttonRow {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.button-anchor {
  width: fit-content;
}

.settings-inline-button {
  width: fit-content;
  min-width: 110px;
  text-align: center;
  border: 0;
  font: inherit;
  color: var(--text);
}

.settings-inline-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.settings-inline-button:disabled {
  opacity: 0.5;
  cursor: default;
}

.status-value {
  font-size: 13px;
  line-height: 1.5;
  color: var(--text);
}

.status-value.on {
  color: var(--accent);
}

.status-value.warn,
.warn-hint {
  color: var(--danger-text);
}

.status-value.warn {
  user-select: text;
}

.quota-bar {
  margin-top: 8px;
  width: min(360px, 100%);
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--bg-elev);
  border: 1px solid var(--border);
}

.quota-bar-fill {
  height: 100%;
  background: var(--accent);
}

.quota-bar.warn .quota-bar-fill {
  background: var(--danger-text);
}

.failure-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: min(520px, 100%);
}

.failure-row {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.4fr);
  gap: 10px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
}

.failure-name,
.failure-meta {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.5;
  user-select: text;
}

.failure-name {
  color: var(--text);
}

.failure-meta {
  color: var(--text-secondary);
}
</style>
