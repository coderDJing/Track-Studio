import { onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import type { SetSyncStatus } from '@shared/setLibrarySync'

const SET_SYNC_DIALOG = 'cloudSync.syncSetLibrary'

export function useSetLibrarySyncEvents(activeDialog: Ref<string>): void {
  const runtime = useRuntimeStore()
  const pendingToken = ref<string | null>(null)
  let notice = ''
  let checkingToken = ''
  let isRunning = false
  let receivedStatus = false
  let mounted = false
  const changed = (_event: unknown, payload: unknown) => {
    if (
      payload &&
      typeof payload === 'object' &&
      'uuids' in payload &&
      Array.isArray(payload.uuids)
    ) {
      emitter.emit('setList/itemsChanged', {
        uuids: payload.uuids.filter((v): v is string => typeof v === 'string')
      })
    }
  }
  const releaseTracks = (_event: unknown, payload: unknown) => {
    if (
      payload &&
      typeof payload === 'object' &&
      'paths' in payload &&
      Array.isArray(payload.paths)
    ) {
      const paths = payload.paths.filter((v): v is string => typeof v === 'string')
      if (paths.length) {
        emitter.emit('playback:release-tracks', { paths })
      }
    }
  }
  const status = (_event: unknown, payload: SetSyncStatus) => {
    receivedStatus = true
    isRunning = payload.running
    pendingToken.value = payload.running ? null : payload.conflictToken
  }
  watch(
    [pendingToken, activeDialog, () => runtime.confirmShow],
    async ([token, dialog, confirmShowing]) => {
      if (!token || token === notice || token === checkingToken) return
      if (dialog === SET_SYNC_DIALOG || dialog === 'cloudSync.settings') {
        notice = token
        return
      }
      if (dialog || confirmShowing) return
      checkingToken = token
      try {
        const state = (await window.electron.ipcRenderer.invoke('setLibrarySync/getState')) as
          { enabled?: boolean; status?: SetSyncStatus } | undefined
        if (!mounted) return
        if (state?.enabled === false) {
          pendingToken.value = null
          return
        }
        if (state?.status) {
          isRunning = state.status.running
          if (!state.status.running && state.status.conflictToken !== token) {
            pendingToken.value = state.status.conflictToken
            return
          }
        }
      } catch {
        if (!mounted) return
      } finally {
        if (checkingToken === token) checkingToken = ''
      }
      if (pendingToken.value !== token || notice === token) return
      if (activeDialog.value === SET_SYNC_DIALOG || activeDialog.value === 'cloudSync.settings') {
        notice = token
        return
      }
      if (activeDialog.value || runtime.confirmShow) return
      notice = token
      const choice = await confirm({
        title: t('cloudSync.setLibrary.conflicts'),
        content: [t('cloudSync.setLibrary.notice')],
        confirmText: t('cloudSync.setLibrary.reviewConflicts'),
        cancelText: t('common.close')
      })
      if (
        choice === 'confirm' &&
        mounted &&
        (pendingToken.value || isRunning) &&
        !activeDialog.value
      )
        activeDialog.value = SET_SYNC_DIALOG
    }
  )
  onMounted(() => {
    mounted = true
    window.electron.ipcRenderer.on('setLibrarySync/status', status)
    window.electron.ipcRenderer.on('setLibrarySync/itemsChanged', changed)
    window.electron.ipcRenderer.on('playback:release-tracks', releaseTracks)
    void window.electron.ipcRenderer.invoke('setLibrarySync/getState').then(
      (state: { enabled: boolean; status: SetSyncStatus }) => {
        if (mounted && !receivedStatus && state.enabled) status(null, state.status)
      },
      () => {}
    )
  })
  onUnmounted(() => {
    mounted = false
    window.electron.ipcRenderer.removeListener('setLibrarySync/status', status)
    window.electron.ipcRenderer.removeListener('setLibrarySync/itemsChanged', changed)
    window.electron.ipcRenderer.removeListener('playback:release-tracks', releaseTracks)
  })
}
