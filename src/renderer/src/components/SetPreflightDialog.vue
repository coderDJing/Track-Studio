<script setup lang="ts">
import {
  ref,
  nextTick,
  onMounted,
  onBeforeUnmount,
  watch,
  watchEffect,
  computed,
  type Ref
} from 'vue'
import { v4 as uuidV4 } from 'uuid'
import utils from '@renderer/utils/utils'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import type {
  SetPreflightProgress,
  SetPreflightIssue,
  SetPreflightReport
} from '@shared/setPreflight'
const props = defineProps<{ uuid: string; name: string; visible: Ref<boolean> }>()
const emit = defineEmits<{ close: []; hide: []; locate: [id: string] }>()
const dialog = ref<HTMLDialogElement>()
const runtime = useRuntimeStore()
const scope = uuidV4()
const state = ref<'running' | 'done' | 'stopped' | 'failed'>('running')
const pendingStop = ref(false)
const total = ref(0),
  checked = ref(0),
  track = ref('')
const issues = ref<SetPreflightIssue[]>([])
let current = '',
  disposeListener: (() => void) | undefined,
  modalActive = false,
  opener: Element | null = null

function activateModalPresence() {
  if (modalActive) return
  modalActive = true
  opener = typeof document !== 'undefined' ? document.activeElement : null
  runtime.openConfirmDialogCount += 1
  utils.setHotkeysScpoe(scope)
}

function releaseModalPresence() {
  if (!modalActive) return
  modalActive = false
  runtime.openConfirmDialogCount = Math.max(0, runtime.openConfirmDialogCount - 1)
  utils.delHotkeysScope(scope)
  if (opener instanceof HTMLElement && opener.isConnected) {
    opener.focus({ preventScroll: true })
  }
  opener = null
}

function keepFocusInsideDialog() {
  if (!props.visible.value) return
  const el = dialog.value
  if (!el || !el.open) return
  if (
    typeof document !== 'undefined' &&
    (!document.activeElement || !el.contains(document.activeElement))
  ) {
    el.focus({ preventScroll: true })
  }
}

watchEffect(
  () => {
    const el = dialog.value
    if (!el) return
    if (props.visible.value && !el.open) {
      activateModalPresence()
      el.showModal()
    }
    if (!props.visible.value && el.open) {
      el.close()
      releaseModalPresence()
    }
  },
  { flush: 'post' }
)
watch([state, pendingStop], async () => {
  await nextTick()
  keepFocusInsideDialog()
})
const summary = computed(() => {
  const counts = { total: total.value, checked: checked.value, count: issues.value.length }
  if (state.value === 'running') return t('playlist.preflightChecking', counts)
  if (state.value === 'stopped') return t('playlist.preflightStopped', counts)
  if (state.value === 'failed') return t('playlist.preflightFailed')
  if (!total.value) return t('playlist.preflightEmpty')
  return t(issues.value.length ? 'playlist.preflightSummary' : 'playlist.preflightOk', counts)
})
const kindText = {
  decode: 'playlist.preflightDecode',
  missing: 'playlist.preflightMissing',
  unreadable: 'playlist.preflightUnreadable',
  pending: 'playlist.preflightPending'
}
const time = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
async function run() {
  if (current) return
  const id = crypto.randomUUID()
  current = id
  state.value = 'running'
  pendingStop.value = false
  track.value = ''
  checked.value = total.value = 0
  issues.value = []
  try {
    const report: SetPreflightReport | null = await window.electron.ipcRenderer.invoke(
      'setList:preflight-run',
      props.uuid,
      id
    )
    if (current !== id) return
    if (report === null) {
      state.value = 'stopped'
      return
    }
    issues.value = report.issues
    checked.value = total.value = report.total
    state.value = 'done'
  } catch {
    if (current === id) state.value = 'failed'
  } finally {
    if (current === id) current = ''
  }
}
function stop() {
  if (current && !pendingStop.value) {
    pendingStop.value = true
    void window.electron.ipcRenderer.invoke('setList:preflight-cancel', current).catch(() => {
      pendingStop.value = false
    })
  }
}
function dismiss() {
  if (state.value === 'running') emit('hide')
  else emit('close')
}
onMounted(() => {
  disposeListener = window.electron.ipcRenderer.on(
    'setList:preflight-progress',
    (_event, progress: SetPreflightProgress) => {
      if (progress.runId !== current) return
      total.value = progress.total
      checked.value = progress.checked
      track.value = progress.name
      if (progress.issue) issues.value.push(progress.issue)
    }
  )
  void run()
})
onBeforeUnmount(() => {
  stop()
  current = ''
  disposeListener?.()
  releaseModalPresence()
})
</script>
<template>
  <dialog
    ref="dialog"
    tabindex="-1"
    :aria-label="t('playlist.preflightTitle')"
    @cancel.prevent="dismiss"
    @keydown.stop
    @keyup.stop
  >
    <header>
      <h2>{{ t('playlist.preflightTitle') }}</h2>
      <span>{{ name }}</span>
    </header>
    <div class="summary">
      <strong role="status">{{ summary }}</strong>
      <template v-if="state === 'running'"
        ><progress :max="total || 1" :value="checked"></progress
        ><span class="track">{{ track }}</span></template
      >
    </div>
    <div v-if="issues.length" class="list">
      <table>
        <thead>
          <tr>
            <th>{{ t('playlist.preflightOrder') }}</th>
            <th>{{ t('playlist.preflightTrack') }}</th>
            <th>{{ t('playlist.preflightResult') }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="issue in issues" :key="issue.itemId">
            <td>{{ issue.position }}</td>
            <td>{{ issue.name }}</td>
            <td>
              {{ t(kindText[issue.kind])
              }}<small v-if="issue.seconds !== undefined">{{
                t('playlist.preflightTime', { time: time(issue.seconds) })
              }}</small>
            </td>
            <td>
              <button type="button" class="button" @click="emit('locate', issue.itemId)">
                {{ t('playlist.preflightLocate') }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <footer>
      <button
        v-if="state === 'running'"
        type="button"
        class="button"
        :disabled="pendingStop"
        :aria-busy="pendingStop"
        @click="stop"
      >
        {{ t(pendingStop ? 'playlist.preflightStopping' : 'playlist.preflightStop') }}</button
      ><button v-else type="button" class="button" @click="run">
        {{ t('playlist.preflightAgain') }}
      </button>
      <button type="button" class="button" @click="dismiss">
        {{ t(state === 'running' ? 'playlist.preflightHide' : 'common.close') }}
      </button>
    </footer>
  </dialog>
</template>
<style scoped>
dialog {
  box-sizing: border-box;
  width: min(650px, 92vw);
  max-height: 75vh;
  padding: 0;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--bg);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: var(--text);
  font: inherit;
}
dialog[open] {
  display: flex;
  flex-direction: column;
}
dialog::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
header,
footer,
.summary {
  padding: 12px 16px;
}
header,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--bg-chrome);
}
header {
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}
h2 {
  margin: 0;
  font-size: 16px;
}
header span,
.track,
small {
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.summary {
  display: grid;
  gap: 6px;
}
progress {
  width: 100%;
  height: 6px;
  appearance: none;
}
progress::-webkit-progress-bar {
  border-radius: 999px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
}
progress::-webkit-progress-value {
  border-radius: 999px;
  background: var(--accent);
  transition: width 0.2s ease;
}
.list {
  overflow: auto;
  min-height: 0;
}
table {
  width: 100%;
  border-spacing: 0;
}
th,
td {
  text-align: left;
  padding: 8px;
  border-bottom: 1px solid var(--border);
  overflow-wrap: anywhere;
}
th {
  position: sticky;
  top: 0;
  background: var(--bg-elev);
  font-size: 12px;
  color: var(--text-secondary);
}
td:first-child {
  font-variant-numeric: tabular-nums;
}
td:last-child {
  white-space: nowrap;
}
small {
  display: block;
}
footer {
  justify-content: flex-end;
  border-top: 1px solid var(--border);
}
button:focus-visible {
  outline: 2px solid var(--accent);
}
</style>
