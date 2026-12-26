import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  emptyAutoImportState,
  type AutoImportAction,
  type AutoImportConfig,
  type AutoImportError,
  type AutoImportRequest,
  type AutoImportResponse,
  type AutoImportState
} from '@shared/autoImport'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import confirm from '@renderer/components/confirmDialog'

const state = shallowRef<AutoImportState>(emptyAutoImportState())
const loaded = ref(false)
const busy = ref(false)
const reviewing = ref(false)
const error = ref<AutoImportError>()
let generation = 0
let lastReceipt = ''
const deferred = new Map<string, AutoImportState>()

function reset() {
  generation++
  loaded.value = false
  reviewing.value = false
  busy.value = false
  error.value = undefined
  lastReceipt = ''
  deferred.clear()
  state.value = emptyAutoImportState()
}

function accept(next: AutoImportState) {
  if (
    state.value.sessionId &&
    (next.sessionId !== state.value.sessionId || next.version <= state.value.version)
  )
    return
  state.value = next
  const receipt = next.receipt
  if (receipt && lastReceipt !== receipt.id) {
    lastReceipt = receipt.id
    // The snapshot service sends the precise row patch. Only counters and import history
    // need a notification here, including when the destination is open in another pane.
    if (receipt.imported) emitter.emit('playlistContentChanged', { uuids: [receipt.playlistId] })
  }
  loaded.value = true
}

async function send(input: AutoImportRequest) {
  if (busy.value && input.action !== 'state') return false
  const epoch = generation
  busy.value = true
  error.value = undefined
  try {
    const response: AutoImportResponse = await window.electron.ipcRenderer.invoke(
      'auto-import:request',
      input
    )
    if (epoch !== generation) return false
    accept(response.state)
    const latest = deferred.get(response.state.sessionId)
    if (latest) accept(latest)
    deferred.clear()
    if (!response.error) return true
    error.value = response.error
  } catch (err) {
    if (epoch !== generation) return false
    console.error('[auto-import] Request failed', err)
    error.value = 'failed'
  } finally {
    if (epoch === generation) busy.value = false
  }
  if (input.action === 'state') {
    state.value = { ...state.value, status: 'failed' }
    loaded.value = true
  } else if (!reviewing.value) {
    await confirm({
      title: t('autoImport.title'),
      content: [t('autoImport.error.' + error.value)],
      confirmShow: false
    })
  }
  return false
}

export function useAutoImport() {
  return {
    state,
    loaded,
    busy,
    reviewing,
    error,
    configure: (config: AutoImportConfig) => send({ action: 'configure', config: { ...config } }),
    refresh: async () => {
      await send({ action: 'refresh' })
    },
    openReview: () => {
      error.value = undefined
      reviewing.value = true
    },
    act: (action: AutoImportAction['action'], ids: string[]) => send({ action, ids })
  }
}

// Only the main page owns a subscription. Opening settings must not add a second listener.
export function useAutoImportHost(libraryId: () => string) {
  let dispose: (() => void) | undefined
  let unwatch: (() => void) | undefined
  onMounted(() => {
    dispose = window.electron.ipcRenderer.on(
      'auto-import:changed',
      (_event, next: AutoImportState) => {
        if (!libraryId()) return
        if (state.value.sessionId) accept(next)
        else if (busy.value && next.version > (deferred.get(next.sessionId)?.version ?? -1))
          deferred.set(next.sessionId, next)
      }
    )
    unwatch = watch(
      libraryId,
      (id) => {
        reset()
        if (id) void send({ action: 'state' })
      },
      { immediate: true }
    )
  })
  onBeforeUnmount(() => {
    reset()
    dispose?.()
    unwatch?.()
  })
  return useAutoImport()
}
