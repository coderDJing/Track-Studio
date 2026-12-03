<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import singleCheckbox from '../singleCheckbox.vue'
import confirm from '../confirmDialog'
import { t } from '@renderer/utils/translate'
import type { SetSyncResolution, SetSyncStatus } from '@shared/setLibrarySync'

const enabled = ref(false)
const busy = ref(false)
const cancelling = ref(false)
const status = ref<SetSyncStatus | null>(null)
const error = ref('')
const refreshError = ref('')
const errorMessage = computed(() => {
  const code = error.value || status.value?.error || refreshError.value
  if (!code) return ''
  const names = [
    'USER_KEY_REQUIRED',
    'MISSING_AUDIO',
    'QUOTA_EXCEEDED',
    'HASH_MISMATCH',
    'LOCAL_CHANGED',
    'BUSY_TRACK',
    'BUSY_LIBRARY',
    'CONTEXT_CHANGED',
    'CLOUD_HISTORY_CHANGED',
    'CONFLICTS_CHANGED',
    'RECOVERY'
  ]
  const name =
    names.find((name) => code.includes(name)) ||
    (code.includes('404') || code.includes('PROTOCOL') ? 'SERVER_UPGRADE' : 'FAILED')
  return t(`cloudSync.setLibrary.errors.${name}`)
})
let timer: ReturnType<typeof setInterval> | null = null
let refreshing = false
let mounted = false
let statusRevision = 0
let enabledRevision = 0
const applyStatus = (next: SetSyncStatus) => {
  status.value = next
  if (!next.running) cancelling.value = false
}
const onStatus = (_event: unknown, next: SetSyncStatus) => {
  statusRevision += 1
  applyStatus(next)
}
async function refresh() {
  if (refreshing) return
  refreshing = true
  const revision = statusRevision
  const enabledAtRequest = enabledRevision
  try {
    const result: { enabled: boolean; status: SetSyncStatus } =
      await window.electron.ipcRenderer.invoke('setLibrarySync/getState')
    if (!mounted) return
    refreshError.value = ''
    if (enabledAtRequest === enabledRevision) enabled.value = result.enabled
    if (revision === statusRevision) applyStatus(result.status)
  } catch (e) {
    if (mounted && revision === statusRevision) refreshError.value = String(e)
  } finally {
    refreshing = false
  }
}
async function changeEnabled(value: boolean) {
  if (busy.value) return
  const previous = enabled.value
  enabledRevision += 1
  enabled.value = value
  busy.value = true
  error.value = ''
  try {
    const result: { enabled: boolean } = await window.electron.ipcRenderer.invoke(
      'setLibrarySync/setEnabled',
      value
    )
    enabled.value = result.enabled
  } catch (e) {
    enabled.value = previous
    error.value = String(e)
  } finally {
    busy.value = false
    await refresh()
  }
}
async function sync(resolution?: SetSyncResolution) {
  if (busy.value || status.value?.running) return
  const conflictToken = status.value?.conflictToken
  if (resolution && !conflictToken) return
  const decision = resolution && conflictToken ? { resolution, conflictToken } : undefined
  busy.value = true
  error.value = ''
  try {
    if (resolution) {
      const choice = await confirm({
        confirmText: t(
          resolution === 'local'
            ? 'cloudSync.setLibrary.keepLocal'
            : 'cloudSync.setLibrary.keepCloud'
        ),
        title: t('cloudSync.setLibrary.conflicts'),
        content: [t(`cloudSync.setLibrary.confirm${resolution === 'local' ? 'Local' : 'Cloud'}`)],
        confirmShow: true
      })
      if (choice !== 'confirm' || !mounted) return
      if (status.value?.conflictToken !== conflictToken) {
        error.value = 'SET_SYNC_CONFLICTS_CHANGED'
        return
      }
    }
    const revision = statusRevision
    const next: SetSyncStatus = await window.electron.ipcRenderer.invoke(
      'setLibrarySync/start',
      decision
    )
    if (mounted && revision === statusRevision) applyStatus(next)
  } catch (e) {
    error.value = String(e)
  } finally {
    busy.value = false
    await refresh()
  }
}
onMounted(() => {
  mounted = true
  window.electron.ipcRenderer.on('setLibrarySync/status', onStatus)
  void refresh()
  timer = setInterval(() => {
    void refresh()
  }, 1500)
})
onUnmounted(() => {
  mounted = false
  window.electron.ipcRenderer.removeListener('setLibrarySync/status', onStatus)
  if (timer) clearInterval(timer)
})
async function cancel() {
  if (cancelling.value) return
  cancelling.value = true
  try {
    await window.electron.ipcRenderer.invoke('setLibrarySync/cancel')
  } catch (e) {
    error.value = String(e)
    cancelling.value = false
  }
}
</script>

<template>
  <div class="set-sync">
    <div class="enable-row">
      <singleCheckbox
        id="set-library-cloud-sync"
        :model-value="enabled"
        :disabled="busy"
        @change="changeEnabled"
      >
        {{ t('cloudSync.setLibrary.enabled') }}
      </singleCheckbox>
    </div>
    <div class="sync-details">
      <p>{{ t('cloudSync.setLibrary.scopeHint') }}</p>
      <p>{{ t('cloudSync.setLibrary.custodyHint') }}</p>
      <p v-if="status?.running" role="status">
        {{ t(`cloudSync.setLibrary.phases.${status.phase}`) }}
        <span v-if="status.total"> · {{ status.done }} / {{ status.total }}</span>
      </p>
      <p v-else-if="status && status.result !== 'idle'" role="status">
        {{ t(`cloudSync.setLibrary.results.${status.result}`) }}
      </p>
      <div
        v-if="status?.running && status.total > 0"
        class="sync-progress"
        role="progressbar"
        :aria-label="t(`cloudSync.setLibrary.phases.${status.phase}`)"
        :aria-valuenow="Math.min(status.done, status.total)"
        aria-valuemin="0"
        :aria-valuemax="status.total"
      >
        <span :style="{ width: `${Math.min(100, (status.done / status.total) * 100)}%` }" />
      </div>
      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>
      <div class="actions">
        <button :disabled="!enabled || busy || status?.running" @click="sync()">
          {{ t('cloudSync.startSync') }}
        </button>
        <button v-if="status?.running" :disabled="cancelling" @click="cancel">
          {{ t('common.cancel') }}
        </button>
      </div>
      <template v-if="status?.result === 'conflicts'">
        <p>{{ t('cloudSync.setLibrary.conflictHint') }}</p>
        <div class="conflict-list">
          <div
            v-for="(conflict, index) in status.conflicts"
            :key="`${conflict.id}-${conflict.field}-${index}`"
            class="conflict"
          >
            <span>{{ conflict.name }}</span>
            <span>{{ t(`cloudSync.setLibrary.fields.${conflict.field}`) }}</span>
          </div>
        </div>
        <div class="actions">
          <button :disabled="busy || !enabled" @click="sync('local')">
            {{ t('cloudSync.setLibrary.keepLocal') }}
          </button>
          <button :disabled="busy || !enabled" @click="sync('cloud')">
            {{ t('cloudSync.setLibrary.keepCloud') }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.set-sync {
  display: flex;
  flex-direction: column;
  min-width: 0;
  text-align: left;
  color: var(--text);
}
.enable-row {
  margin-top: 18px;
  font-size: 13px;
}
.sync-details {
  min-width: 0;
  margin-top: 4px;
}
p {
  margin: 6px 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
button {
  font: inherit;
  font-size: 12px;
  padding: 6px 12px;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 5px;
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:hover:enabled {
  border-color: var(--accent);
}
.error {
  color: var(--danger-text);
}
.sync-progress {
  height: 5px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--hover);
}
.sync-progress span {
  display: block;
  height: 100%;
  background: var(--accent);
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.conflict-list {
  max-height: 180px;
  overflow: auto;
}
.conflict {
  padding: 5px 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  overflow-wrap: anywhere;
}
</style>
