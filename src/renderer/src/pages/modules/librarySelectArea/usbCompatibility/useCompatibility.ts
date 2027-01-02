import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type {
  CompatibilityProgress,
  CompatibilityReport,
  CompatibilityRequest,
  CompatibilityResult,
  DeviceSelection
} from '@shared/usbCompatibility'
import type { CatalogSource } from '@shared/usbCompatibilityCatalog'
import { devices, validFirmware } from '@shared/usbCompatibilityRules'
import { i18n } from '@renderer/i18n'
import { t } from '@renderer/utils/translate'
import { evaluate, type Assessment } from './assessment'

export const tr = (key: string, values?: Record<string, unknown>) =>
  t('usbCompatibility.' + key, values)
type Preset = { name: string; devices: DeviceSelection[] }
const storage = 'trackStudio.usbCompatibility.presets.v1'
let lastAssessedDevices: DeviceSelection[] = []
export function recentUsbDeviceSelection() {
  return lastAssessedDevices.map((d) => ({ ...d }))
}
export function readPresets(): Preset[] {
  try {
    const all: Preset[] = JSON.parse(localStorage.getItem(storage) ?? '[]')
    return all.filter(
      (p) =>
        typeof p?.name === 'string' &&
        Array.isArray(p.devices) &&
        p.devices.length &&
        p.devices.every(
          (d) =>
            typeof d?.firmware === 'string' &&
            validFirmware(d.firmware) &&
            devices.some((model) => model.id === d.id)
        )
    )
  } catch {
    return []
  }
}
export function useCompatibility(source: CatalogSource) {
  const ipc = window.electron.ipcRenderer
  const choices = ref<DeviceSelection[]>([])
  const valid = computed(
    () => choices.value.length > 0 && choices.value.every((d) => validFirmware(d.firmware))
  )
  const presets = ref(readPresets())
  const preset = ref('')
  const presetError = ref('')
  const mode = ref<'ready' | 'scanning' | 'results' | 'stopped' | 'error'>('ready')
  const collapsed = ref(false)
  const progress = shallowRef<CompatibilityProgress>()
  const report = shallowRef<CompatibilityReport>()
  const assessment = shallowRef<Assessment>()
  const error = ref('')
  const runId = ref('')
  const scanning = computed(() => mode.value === 'scanning')
  const evaluating = computed(
    () => !!report.value && valid.value && !assessment.value && !error.value
  )
  function select(id: string) {
    if (choices.value.some((d) => d.id === id))
      choices.value = choices.value.filter((d) => d.id !== id)
    else choices.value.push({ id, firmware: '' })
  }
  function loadPreset(name: string) {
    const p = presets.value.find((p) => p.name === name)
    if (!p) return
    choices.value = p.devices.map((x) => ({ ...x }))
    preset.value = p.name
  }
  function storePreset(remove = false) {
    const name = preset.value.trim()
    if (!name || (!valid.value && !remove)) return
    const all = presets.value.filter((p) => p.name !== name)
    if (!remove) all.push({ name, devices: choices.value.map((x) => ({ ...x })) })
    try {
      localStorage.setItem(storage, JSON.stringify(all))
      presets.value = all
      preset.value = remove ? '' : name
      presetError.value = ''
    } catch {
      presetError.value = tr('saveFail')
    }
  }
  const unsub = ipc.on(
    'pioneer-device-library:compatibility-progress',
    (_: unknown, data: CompatibilityProgress) => {
      if (data.runId === runId.value && scanning.value) progress.value = data
    }
  )
  function release() {
    const id = runId.value
    runId.value = ''
    if (id)
      void ipc.invoke('pioneer-device-library:compatibility-cancel', id).catch(() => {
        error.value = tr('stopFail')
      })
  }
  function cancel() {
    mode.value = 'stopped'
    release()
  }
  async function start(force = false) {
    if (scanning.value || !valid.value) return
    release()
    error.value = ''
    report.value = undefined
    assessment.value = undefined
    progress.value = undefined
    mode.value = 'scanning'
    const id = crypto.randomUUID()
    runId.value = id
    const request: CompatibilityRequest = { ...source, force, runId: id }
    try {
      const reply: CompatibilityResult<CompatibilityReport> = await ipc.invoke(
        'pioneer-device-library:compatibility-scan',
        request
      )
      if (id !== runId.value) return
      if (!reply.ok) throw new Error(reply.error)
      report.value = reply.result
      mode.value = 'results'
    } catch (err) {
      if (id !== runId.value) return
      const message = err instanceof Error ? err.message : String(err)
      error.value = message === 'USB_DEVICE_CHANGED' ? tr('changed') : message
      mode.value = 'error'
      release()
    }
  }
  watch(
    () => [report.value, JSON.stringify(choices.value), i18n.global.locale.value],
    (_, __, onCleanup) => {
      assessment.value = undefined
      if (!report.value || !valid.value) return
      const abort = new AbortController()
      onCleanup(() => abort.abort())
      const snapshot = choices.value.map((d) => ({ ...d }))
      const language = i18n.global.locale.value === 'zh-CN' ? 'zh' : 'en'
      void evaluate(report.value, snapshot, language, abort.signal)
        .then((value) => {
          if (abort.signal.aborted) return
          lastAssessedDevices = snapshot
          assessment.value = value
        })
        .catch((err) => {
          if (!abort.signal.aborted) error.value = String(err)
        })
    }
  )
  onBeforeUnmount(() => {
    unsub()
    release()
  })
  return {
    choices,
    valid,
    presets,
    preset,
    presetError,
    loadPreset,
    storePreset,
    select,
    runId,
    collapsed,
    progress,
    report,
    assessment,
    error,
    scanning,
    evaluating,
    mode,
    cancel,
    start
  }
}
