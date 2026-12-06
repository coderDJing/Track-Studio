import { computed, ref } from 'vue'
import type { StudioSourceResult } from '@shared/mixtapeStudioSource'
import type { useMixtape } from '@renderer/composables/useMixtape'

export function useMixtapeStudioSourceMenu(
  mixtape: ReturnType<typeof useMixtape>,
  trackId: () => string | undefined,
  toast: (message: string) => void,
  flushSavedEdits: () => Promise<void>
) {
  const track = computed(() => mixtape.tracks.value.find(({ id }) => id === trackId()))
  const busy = ref(false)
  const visible = computed(() => !!track.value)
  const action = computed(() =>
    track.value?.fileMissing ? 'mixtape.studio.relinkSource' : 'mixtape.studio.locateSource'
  )

  async function run() {
    const source = track.value
    const playlistId = mixtape.mixtapePlaylistId.value
    if (!source || !playlistId || busy.value) return
    mixtape.closeTrackContextMenu()
    busy.value = true
    try {
      const channel = source.fileMissing
        ? 'mixtape:studio-relink-source'
        : 'mixtape:studio-locate-source'
      const result: StudioSourceResult = await window.electron.ipcRenderer.invoke(channel, {
        playlistId,
        itemId: source.id
      })
      if (result === 'located' || result === 'cancelled') return
      if (result === 'ready' || result === 'missing') {
        await flushSavedEdits()
        await mixtape.refreshStudioSources()
      }
      const text = {
        ready: 'sourceRelinked',
        missing: 'sourceMissing',
        managed: 'sourceManaged',
        unavailable: 'sourceUnavailable',
        'invalid-audio': 'sourceInvalidAudio'
      }[result]
      toast(mixtape.t(`mixtape.studio.${text}`))
    } catch (error) {
      console.error('[mixtape] source action failed', error)
      toast(mixtape.t('mixtape.studio.sourceActionFailed'))
    } finally {
      busy.value = false
    }
  }

  return { action, visible, busy, run }
}
