import { computed, onMounted, onUnmounted, ref } from 'vue'
import { t } from '@renderer/utils/translate'
import { browserOutputError } from '@renderer/pages/modules/songPlayer/browserPlayerOutputPreference'
import type { AudioOutputOption, SettingDialogOption, SettingDialogRuntimeStore } from './context'
import { useRecentSettings } from './useRecentSettings'

type OutputOption = SettingDialogOption & { disabled?: boolean }

export const useAudioOutputDevices = (runtime: {
  setting: Pick<SettingDialogRuntimeStore['setting'], 'audioOutputDeviceId'>
}) => {
  const { rememberRecentSetting } = useRecentSettings()
  const devices = ref<AudioOutputOption[]>([])
  const isEnumerating = ref(false)
  const enumerated = ref(false)
  const refreshFailure = ref<string | null>(null)
  const mediaDevices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices
  const supported = typeof mediaDevices?.enumerateDevices === 'function'
  let refreshRevision = 0
  const selected = computed(() => {
    const preference = runtime.setting.audioOutputDeviceId
    return preference === 'default' ? '' : preference || ''
  })
  const missingSelection = computed(
    () => !!selected.value && !devices.value.some((device) => device.deviceId === selected.value)
  )

  const options = computed<OutputOption[]>(() => {
    const list: OutputOption[] = [
      { label: t('player.audioOutputFollowSystem'), value: '' },
      ...devices.value.map((device, index) => ({
        label: device.label || t('player.audioOutputDeviceUnknown') + ' ' + (index + 1),
        value: device.deviceId
      }))
    ]
    if (missingSelection.value) {
      const label =
        enumerated.value && !refreshFailure.value
          ? t('player.audioOutputUnavailableOption')
          : t('player.audioOutputSavedDevice')
      list.push({ label, value: selected.value, disabled: true })
    }
    return list
  })

  const error = computed(() => {
    if (!supported) return t('player.audioOutputNotSupported')
    if (refreshFailure.value !== null) {
      return t('player.audioOutputRefreshFailed', { reason: refreshFailure.value })
    }
    if (enumerated.value && !isEnumerating.value && missingSelection.value) {
      return t('player.audioOutputDeviceUnavailable')
    }
    if (browserOutputError.value?.deviceId === selected.value)
      return t('player.audioOutputRouteFailed')
    return null
  })

  const refresh = async () => {
    if (!supported || !mediaDevices) return
    const revision = ++refreshRevision
    isEnumerating.value = true
    refreshFailure.value = null
    try {
      const allDevices = await mediaDevices.enumerateDevices()
      if (revision !== refreshRevision) return
      const outputs = new Map<string, string>()
      for (const { kind, deviceId, label } of allDevices) {
        if (kind !== 'audiooutput' || !deviceId || deviceId === 'default') continue
        outputs.set(deviceId, label || outputs.get(deviceId) || '')
      }
      devices.value = [...outputs].map(([deviceId, label]) => ({ deviceId, label }))
      enumerated.value = true
    } catch (cause) {
      if (revision !== refreshRevision) return
      refreshFailure.value = cause instanceof Error ? cause.message : String(cause || '')
    } finally {
      if (revision === refreshRevision) isEnumerating.value = false
    }
  }

  const handleChange = (value: unknown) => {
    if (typeof value !== 'string' || value === selected.value) return
    if (value && !devices.value.some((device) => device.deviceId === value)) return
    runtime.setting.audioOutputDeviceId = value
    rememberRecentSetting('audioOutputDeviceId')
  }

  const handleDeviceChange = () => void refresh()
  onMounted(() => {
    mediaDevices?.addEventListener?.('devicechange', handleDeviceChange)
    void refresh()
  })
  onUnmounted(() => {
    refreshRevision++
    mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange)
  })

  return {
    audioOutputDevices: devices,
    selectedAudioOutputId: selected,
    isEnumeratingAudioOutputs: isEnumerating,
    audioOutputError: error,
    audioOutputSupported: supported,
    audioOutputSelectOptions: options,
    refreshAudioOutputDevices: refresh,
    handleAudioOutputChange: handleChange
  }
}
