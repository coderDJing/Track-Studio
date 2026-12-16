<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import singleCheckbox from '../singleCheckbox.vue'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import confirm from '../confirmDialog'
import SetLibrarySyncConflicts from './SetLibrarySyncConflicts.vue'
import { t } from '@renderer/utils/translate'
import type { SetSyncResolution, SetSyncStatus } from '@shared/setLibrarySync'

const enabled = ref(false)
const busy = ref(false)
const cancelling = ref(false)
const status = ref<SetSyncStatus | null>(null)
const conflictToken = computed(() =>
  enabled.value && !status.value?.running ? status.value?.conflictToken : null
)
const selected = ref<{ token: string; choices: Record<string, SetSyncResolution> }>({
  token: '',
  choices: {}
})
const choices = computed(() =>
  selected.value.token === conflictToken.value ? selected.value.choices : {}
)
const allPads = computed(
  () =>
    !!status.value?.conflicts.length &&
    status.value.conflicts.every((c) => c.field.startsWith('hotCue.'))
)
const allChosen = computed(
  () => allPads.value && status.value!.conflicts.every((c) => choices.value[c.id + '/' + c.field])
)
const remainingCueCount = computed(() =>
  allPads.value && status.value
    ? status.value.conflicts.filter((c) => !choices.value[c.id + '/' + c.field]).length
    : 0
)
const startSyncDisabledHint = computed(() => {
  if (!enabled.value) return t('cloudSync.setLibrary.disabledHint')
  if (status.value?.running) return t('cloudSync.errors.syncInProgress')
  return ''
})
const applyDisabledHint = computed(() =>
  !allChosen.value && remainingCueCount.value
    ? t('cloudSync.setLibrary.applyDisabledHint', { remaining: remainingCueCount.value })
    : ''
)
function choose(key: string, side: SetSyncResolution) {
  if (conflictToken.value)
    selected.value = { token: conflictToken.value, choices: { ...choices.value, [key]: side } }
}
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
    'TIMEOUT',
    'SUSPENDED',
    'RECOVERY'
  ]
  if (code.includes('HTTP_401') || code.includes('HTTP_403'))
    return t('cloudSync.setLibrary.errors.ACCESS_DENIED')
  if (code.includes('HTTP_429')) return t('cloudSync.setLibrary.errors.RATE_LIMITED')
  if (code.includes('INVALID_RESPONSE') || code.includes('INVALID_SNAPSHOT'))
    return t('cloudSync.setLibrary.errors.INVALID_DATA')
  if (
    code.includes('BLOB_NOT_READY') ||
    code.includes('INVALID_OFFSET') ||
    code.includes('OFFSET_MISMATCH')
  )
    return t('cloudSync.setLibrary.errors.UPLOAD_INCOMPLETE')
  const name =
    names.find((name) => code.includes(name)) ||
    (code.includes('HTTP_404') || code.includes('HTTP_501') || code.includes('PROTOCOL')
      ? 'SERVER_UPGRADE'
      : 'FAILED')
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
  error.value = ''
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
  const activeElement = typeof document !== 'undefined' ? document.activeElement : null
  const keepCheckboxFocus =
    typeof HTMLElement !== 'undefined' &&
    activeElement instanceof HTMLElement &&
    activeElement.id === 'set-library-cloud-sync'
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
    if (mounted) enabled.value = result.enabled
  } catch (e) {
    if (mounted) {
      enabled.value = previous
      error.value = String(e)
    }
  } finally {
    busy.value = false
    if (mounted) {
      await refresh()
      if (mounted && keepCheckboxFocus && typeof document !== 'undefined') {
        await nextTick()
        if (mounted && document.activeElement === document.body) {
          document.getElementById('set-library-cloud-sync')?.focus({ preventScroll: true })
        }
      }
    }
  }
}
let syncPending = false
async function sync(resolution?: SetSyncResolution, applyChoices = false) {
  if (!enabled.value || busy.value || syncPending || status.value?.running) return
  const reviewedToken = conflictToken.value
  if (resolution && !reviewedToken) return
  const opener =
    typeof document !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  const decision =
    resolution && reviewedToken
      ? {
          resolution,
          conflictToken: reviewedToken,
          ...(applyChoices ? { choices: { ...choices.value } } : {})
        }
      : undefined
  syncPending = true
  error.value = ''
  try {
    if (resolution) {
      const choice = await confirm({
        confirmText: applyChoices
          ? t('cloudSync.setLibrary.applyCueChoices')
          : t(
              resolution === 'local'
                ? 'cloudSync.setLibrary.keepLocal'
                : 'cloudSync.setLibrary.keepCloud'
            ),
        title: t('cloudSync.setLibrary.conflicts'),
        content: [
          applyChoices
            ? t('cloudSync.setLibrary.confirmCueChoices')
            : t(`cloudSync.setLibrary.confirm${resolution === 'local' ? 'Local' : 'Cloud'}`)
        ],
        destructive: true,
        confirmOnEnter: false
      })
      if (choice !== 'confirm' || !mounted) return
      if (conflictToken.value !== reviewedToken) {
        error.value = 'SET_SYNC_CONFLICTS_CHANGED'
        return
      }
    }
    busy.value = true
    const revision = statusRevision
    const next: SetSyncStatus = await window.electron.ipcRenderer.invoke(
      'setLibrarySync/start',
      decision
    )
    if (mounted && revision === statusRevision) applyStatus(next)
  } catch (e) {
    if (mounted) error.value = String(e)
  } finally {
    syncPending = false
    busy.value = false
    if (mounted) {
      await refresh()
      if (mounted && opener && typeof document !== 'undefined') {
        await nextTick()
        if (
          mounted &&
          document.activeElement === document.body &&
          opener.isConnected &&
          !opener.matches(':disabled')
        ) {
          opener.focus({ preventScroll: true })
        }
      }
    }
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
    if (mounted) error.value = String(e)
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
        <bubbleBoxTrigger tag="span" class="action-anchor" :title="startSyncDisabledHint">
          <button type="button" :disabled="!enabled || busy || status?.running" @click="sync()">
            {{ t(conflictToken ? 'cloudSync.setLibrary.recheckConflicts' : 'cloudSync.startSync') }}
          </button>
        </bubbleBoxTrigger>
        <button v-if="status?.running" type="button" :disabled="cancelling" @click="cancel">
          {{ t('common.cancel') }}
        </button>
      </div>
      <template v-if="conflictToken && status">
        <p>
          {{
            t(
              allPads ? 'cloudSync.setLibrary.cueConflictHint' : 'cloudSync.setLibrary.conflictHint'
            )
          }}
        </p>
        <SetLibrarySyncConflicts
          :conflicts="status.conflicts"
          :token="conflictToken"
          :choices="choices"
          @choose="choose"
        />
        <div v-if="allPads" class="actions">
          <bubbleBoxTrigger tag="span" class="action-anchor" :title="applyDisabledHint">
            <button type="button" :disabled="busy || !allChosen" @click="sync('cloud', true)">
              {{ t('cloudSync.setLibrary.applyCueChoices') }}
            </button>
          </bubbleBoxTrigger>
        </div>
        <div v-else class="actions">
          <button type="button" :disabled="busy || !enabled" @click="sync('local')">
            {{ t('cloudSync.setLibrary.keepLocal') }}
          </button>
          <button type="button" :disabled="busy || !enabled" @click="sync('cloud')">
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
.action-anchor {
  display: inline-flex;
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
  user-select: text;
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
</style>
