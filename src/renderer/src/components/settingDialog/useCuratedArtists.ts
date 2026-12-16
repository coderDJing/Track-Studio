import { computed, onUnmounted, ref } from 'vue'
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
  let mounted = true

  onUnmounted(() => {
    mounted = false
  })

  const clear = async () => {
    if (clearing.value) return
    clearing.value = true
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

      const response = await window.electron.ipcRenderer.invoke('curatedArtists:clear')
      runtime.curatedArtistFavorites = Array.isArray(response?.items) ? response.items : []
      if (!mounted) return
      await confirm({
        title: t('common.success'),
        content: [t('settings.curatedArtistTracking.clearSuccess')],
        confirmShow: false
      })
    } catch (error) {
      if (mounted) {
        await confirm({
          title: t('common.error'),
          content: [t('settings.curatedArtistTracking.clearFailed'), getErrorMessage(error)],
          confirmShow: false
        })
      }
    } finally {
      clearing.value = false
    }
  }

  const openManager = async () => {
    if (managing.value) return
    managing.value = true
    try {
      const result = await curatedArtistLibraryDialog(
        runtime.curatedArtistFavorites.map((item) => ({ ...item }))
      )
      if (result === 'cancel' || !mounted) return

      const snapshot = await window.electron.ipcRenderer.invoke('curatedArtists:setAll', result)
      runtime.curatedArtistFavorites = Array.isArray(snapshot?.items) ? snapshot.items : []
    } catch (error) {
      if (mounted) {
        await confirm({
          title: t('common.error'),
          content: [t('settings.curatedArtistTracking.managerSaveFailed'), getErrorMessage(error)],
          confirmShow: false
        })
      }
    } finally {
      managing.value = false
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
