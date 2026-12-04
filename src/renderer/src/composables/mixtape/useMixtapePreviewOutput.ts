import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import {
  createAudioContext,
  unregisterAudioContext
} from '@renderer/pages/modules/songPlayer/browserPlayerAudioContext'
import { createAudioSinkRouter, type AudioSink } from '@renderer/utils/audioSinkRouting'
import { readWindowVolume, writeWindowVolume } from '@renderer/utils/windowVolume'
import type { useMixtape } from '../useMixtape'

type OutputDevice = Pick<MediaDeviceInfo, 'deviceId' | 'groupId' | 'kind' | 'label'>
type Choice = { id: string; name: string }
const main: Choice = { id: '', name: '' }
const deviceKey = 'frkb_mixtape_preview_device'
const volumeKey = 'frkb_mixtape_preview_volume'

function readChoice(): Choice {
  try {
    const value = JSON.parse(localStorage.getItem(deviceKey) || 'null')
    if (value && typeof value.id === 'string' && typeof value.name === 'string') return value
  } catch {}
  return main
}

// Chromium exposes the system output twice, under "default" and its physical device ID.
// A shared or unidentified physical output cannot be offered as a private cue destination.
export function independentPreviewDevices(devices: readonly OutputDevice[]) {
  const outputs = devices.filter((d) => d.kind === 'audiooutput')
  const system = outputs.find((d) => d.deviceId === 'default')
  if (!system?.groupId) return []
  const physical = outputs.filter(
    (d) => d.deviceId && !['default', 'communications'].includes(d.deviceId)
  )
  const isSystemOutput = (d: OutputDevice) =>
    d.groupId === system.groupId ||
    (!!d.label && (system.label === d.label || system.label.endsWith(' - ' + d.label)))
  if (!physical.some(isSystemOutput)) return []
  return physical.filter((d) => d.groupId && !isSystemOutput(d))
}

export function useMixtapePreviewOutput(
  visible: Ref<boolean>,
  t: ReturnType<typeof useMixtape>['t'],
  stop: () => void,
  notify: (message: string) => void
) {
  const device = ref(readChoice())
  const volume = ref(readWindowVolume(volumeKey))
  const devices = shallowRef<OutputDevice[]>([])
  const media = navigator.mediaDevices
  let context: AudioContext | undefined
  let gain: GainNode | undefined
  let revision = 0
  const available = computed(
    () => !device.value.id || devices.value.some((d) => d.deviceId === device.value.id)
  )
  const options = computed(() => [
    { value: '', label: t('mixtape.orderAudition.mainOutput') },
    ...devices.value.map((d, i) => ({
      value: d.deviceId,
      label: d.label || t('player.audioOutputDeviceUnknown') + ' ' + (i + 1)
    })),
    ...(!devices.value.length && !device.value.id
      ? [
          {
            value: null,
            label: t('mixtape.orderAudition.connectDevice'),
            disabled: true
          }
        ]
      : []),
    ...(!available.value
      ? [
          {
            value: device.value.id,
            label: t('mixtape.orderAudition.unavailable', { name: device.value.name }),
            disabled: true
          }
        ]
      : [])
  ])

  function release() {
    if (!context) return
    const previous = context
    context = undefined
    gain?.disconnect()
    gain = undefined
    unregisterAudioContext(previous)
    if (previous.state !== 'closed')
      void previous
        .close()
        .catch((error) => console.error('[mixtape] Closing cue output failed', error))
  }

  function lost() {
    stop()
    notify(t('mixtape.orderAudition.deviceLost'))
  }

  async function refresh() {
    const version = ++revision
    let found: OutputDevice[] = []
    try {
      if (media && 'setSinkId' in AudioContext.prototype)
        found = independentPreviewDevices(await media.enumerateDevices())
    } catch (error) {
      console.error('[mixtape] Could not list cue outputs', error)
    }
    if (version === revision) {
      devices.value = found
      if (context && !available.value) lost()
    }
  }

  function choose(id: unknown) {
    if (typeof id !== 'string' || id === device.value.id) return
    const item = options.value.find((d) => d.value === id)
    if (!item || (id && !devices.value.some((d) => d.deviceId === id))) return
    stop()
    device.value = id ? { id, name: item.label } : main
    localStorage.setItem(deviceKey, JSON.stringify(device.value))
  }

  function setVolume(value: number) {
    volume.value = writeWindowVolume(volumeKey, value)
  }
  watch(
    volume,
    (value) => {
      if (gain && context) gain.gain.setTargetAtTime(value, context.currentTime, 0.01)
    },
    { flush: 'sync' }
  )

  async function open(id: string, current: () => boolean) {
    await refresh()
    if (!current()) return
    if (!available.value) throw new Error('Cue output is unavailable')
    const ctx = createAudioContext()
    if (!ctx) throw new Error('Could not create cue output')
    context = ctx
    const sinkId = () => (ctx as AudioContext & { readonly sinkId?: string }).sinkId
    const router = createAudioSinkRouter(() => (context === ctx ? (ctx as AudioSink) : null))
    router.select(id)
    await router.sync()
    if (!current()) return
    if (sinkId() !== id) throw new Error('Cue output was not assigned')
    ctx.addEventListener('sinkchange', () => {
      if (context === ctx && sinkId() !== id) lost()
    })
    ctx.addEventListener('error', () => {
      if (context === ctx) lost()
    })
    gain = ctx.createGain()
    gain.gain.value = volume.value
    gain.connect(ctx.destination)
    return { context: ctx, output: gain }
  }

  function storage(event: StorageEvent) {
    if (event.key === deviceKey || event.key === null) {
      const next = readChoice()
      if (device.value.id !== next.id) {
        stop()
        device.value = next
      }
    }
    if (event.key === volumeKey || event.key === null) {
      volume.value = readWindowVolume(volumeKey)
    }
  }
  watch(
    visible,
    (show, _, cleanup) => {
      if (!show) return
      void refresh()
      media?.addEventListener('devicechange', refresh)
      cleanup(() => {
        revision++
        media?.removeEventListener('devicechange', refresh)
      })
    },
    { immediate: true }
  )
  window.addEventListener('storage', storage)
  onScopeDispose(() => {
    window.removeEventListener('storage', storage)
    release()
  })
  return { device, available, options, choose, volume, setVolume, release, open }
}
