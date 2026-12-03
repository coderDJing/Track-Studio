import { onMounted, onUnmounted, shallowRef, watch, type ShallowRef } from 'vue'
import confirmDialog from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import type { WebAudioPlayer } from './webAudioPlayer'

export const browserOutputError = shallowRef<{ deviceId: string } | null>(null)

export function reportBrowserOutputResult(deviceId: string, error?: unknown) {
  if (error) browserOutputError.value = { deviceId }
  else if (browserOutputError.value) browserOutputError.value = null
}

let showingError = false
export function showBrowserOutputBlocked() {
  if (showingError) return
  showingError = true
  void confirmDialog({
    title: t('player.audioOutputDevice'),
    content: [t('player.audioOutputRouteFailed')],
    confirmShow: false
  }).finally(() => {
    showingError = false
  })
}

export function useBrowserOutputPreference(
  preference: () => string | undefined,
  player: ShallowRef<WebAudioPlayer | null>
) {
  watch(
    [preference, player],
    ([deviceId, current]) => {
      if (browserOutputError.value?.deviceId !== deviceId) browserOutputError.value = null
      void current?.setOutputDevice(deviceId || '').catch(() => {})
    },
    { immediate: true, flush: 'sync' }
  )

  const deviceChanged = () => void player.value?.retryOutputDevice().catch(() => {})
  onMounted(() => navigator.mediaDevices?.addEventListener?.('devicechange', deviceChanged))
  onUnmounted(() => navigator.mediaDevices?.removeEventListener?.('devicechange', deviceChanged))
}
