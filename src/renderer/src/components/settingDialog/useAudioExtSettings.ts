import { computed, nextTick, onUnmounted, ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { SUPPORTED_AUDIO_FORMATS } from '@shared/audioFormats'
import type { SettingDialogRuntimeStore, SettingPersist } from './context'

type AudioFormatKey = (typeof SUPPORTED_AUDIO_FORMATS)[number]
type AudioExt = Record<AudioFormatKey, boolean>

const normalizeConfiguredAudioExts = (values: unknown): Set<string> => {
  if (!Array.isArray(values)) return new Set()
  const normalized = new Set<string>()
  for (const raw of values) {
    const text = String(raw || '')
      .trim()
      .toLowerCase()
    if (!text) continue
    normalized.add(text.startsWith('.') ? text : `.${text}`)
  }
  return normalized
}

export const useAudioExtSettings = (
  runtime: SettingDialogRuntimeStore,
  persist: SettingPersist
) => {
  const allFormats = SUPPORTED_AUDIO_FORMATS
  const configuredExtensions = normalizeConfiguredAudioExts(runtime.setting.audioExt)
  const audioExt = ref<AudioExt>(
    Object.fromEntries(
      allFormats.map((format) => [format, configuredExtensions.has(`.${format}`)])
    ) as AudioExt
  )

  let previousAudioExt = { ...audioExt.value } as AudioExt
  let mounted = true
  let busyPromptOpen = false

  onUnmounted(() => {
    mounted = false
  })

  const selectedCount = computed(
    () => Object.values(audioExt.value).filter((checked) => checked).length
  )

  const isLastSelectedFormat = (format: AudioFormatKey) =>
    audioExt.value[format] && selectedCount.value <= 1

  const extChange = async () => {
    await nextTick()
    if (!mounted) return
    if (runtime.isProgressing) {
      audioExt.value = { ...previousAudioExt }
      if (busyPromptOpen) return
      busyPromptOpen = true
      try {
        await confirm({
          title: t('common.setting'),
          content: [t('import.waitForTask')],
          confirmShow: false
        })
      } finally {
        busyPromptOpen = false
      }
      return
    }

    const selectedExt = Object.entries(audioExt.value)
      .filter(([, checked]) => checked)
      .map(([format]) => `.${format}`)
    if (selectedExt.length === 0) {
      audioExt.value = { ...previousAudioExt }
      return
    }

    const nextSnapshot = { ...audioExt.value } as AudioExt
    try {
      await persist('scanFormats', { audioExt: selectedExt })
      previousAudioExt = nextSnapshot
    } catch {
      if (mounted) {
        audioExt.value = { ...previousAudioExt }
      }
    }
  }

  return {
    allFormats,
    audioExt,
    isLastSelectedFormat,
    extChange
  }
}
