import { computed, nextTick, onUnmounted, ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import curatedArtistLibraryDialog from '@renderer/components/curatedArtistLibraryDialog'
import { t } from '@renderer/utils/translate'
import type { SettingDialogRuntimeStore } from './context'

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || '')

export const useCuratedArtists = (runtime: SettingDialogRuntimeStore) => {
  const count = computed(() => runtime.curatedArtistFavorites.length)
  const clearing = ref(false)
  const managing = ref(false)
  let clearPending = false
  let managePending = false
  let mounted = true

  const restoreOpenerFocus = async (opener: HTMLElement | null) => {
    if (!mounted || !opener || typeof document === 'undefined') return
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

  onUnmounted(() => {
    mounted = false
  })

  const clear = async () => {
    if (clearing.value || clearPending) return
    const opener =
      typeof document !== 'undefined' &&
      typeof HTMLElement !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    clearPending = true
    try {
      if (count.value <= 0) {
        await confirm({
          title: t('common.setting'),
          content: [t('settings.curatedArtistTracking.emptyHint')],
          confirmShow: false
        })
        return
      }

      const result = await confirm({
        confirmText: t('settings.curatedArtistTracking.clearButton'),
        title: t('common.warning'),
        content: [
          t('settings.curatedArtistTracking.clearConfirmLine1'),
          t('settings.curatedArtistTracking.clearConfirmLine2')
        ],
        destructive: true,
        confirmOnEnter: false
      })
      if (result !== 'confirm' || !mounted) return

      clearing.value = true
      const response = await window.electron.ipcRenderer.invoke('curatedArtists:clear')
      runtime.curatedArtistFavorites = Array.isArray(response?.items) ? response.items : []
      clearing.value = false
      if (!mounted) return
      await confirm({
        title: t('common.success'),
        content: [t('settings.curatedArtistTracking.clearSuccess')],
        confirmShow: false
      })
    } catch (error) {
      clearing.value = false
      if (mounted) {
        await confirm({
          title: t('common.error'),
          content: [t('settings.curatedArtistTracking.clearFailed'), getErrorMessage(error)],
          confirmShow: false
        })
      }
    } finally {
      clearPending = false
      clearing.value = false
      await restoreOpenerFocus(opener)
    }
  }

  const openManager = async () => {
    if (managing.value || managePending) return
    const opener =
      typeof document !== 'undefined' &&
      typeof HTMLElement !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    managePending = true
    try {
      const result = await curatedArtistLibraryDialog(
        runtime.curatedArtistFavorites.map((item) => ({ ...item }))
      )
      if (result === 'cancel' || !mounted) return

      managing.value = true
      const snapshot = await window.electron.ipcRenderer.invoke('curatedArtists:setAll', result)
      runtime.curatedArtistFavorites = Array.isArray(snapshot?.items) ? snapshot.items : []
      managing.value = false
    } catch (error) {
      managing.value = false
      if (mounted) {
        await confirm({
          title: t('common.error'),
          content: [t('settings.curatedArtistTracking.managerSaveFailed'), getErrorMessage(error)],
          confirmShow: false
        })
      }
    } finally {
      managePending = false
      managing.value = false
      await restoreOpenerFocus(opener)
    }
  }

  return {
    curatedArtistFavoritesCount: count,
    clearingCuratedArtists: clearing,
    openingCuratedArtistsManager: managing,
    clearCuratedArtistFavorites: clear,
    openCuratedArtistFavoritesDialog: openManager
  }
}
