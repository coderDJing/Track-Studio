import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { ref, provide, type InjectionKey } from 'vue'
import { readStudioPhrases, type StudioPhrase } from '@shared/mixtapeStudioPhrases'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { MixtapeTrack } from './types'

export const phraseOverridesKey: InjectionKey<ReturnType<typeof useStudioPhraseOverrides>> =
  Symbol('phraseOverrides')
export function useStudioPhraseOverrides(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>
) {
  const busy = ref(false)
  async function save(track: MixtapeTrack, phrases: StudioPhrase[] | null) {
    const playlistId = mix.mixtapePlaylistId.value
    const { id: trackId, filePath } = track
    const previous = readStudioPhrases(track.studioPhrases)
    const next = readStudioPhrases(phrases)
    const error = () => ui.showToast(mix.t('mixtape.studio.phraseSaveError'))
    if (phrases && !next) {
      error()
      return false
    }
    if (JSON.stringify(previous) === JSON.stringify(next)) return true
    async function write(before: StudioPhrase[] | null, after: StudioPhrase[] | null) {
      if (busy.value || mix.outputRunning.value || mix.mixtapePlaylistId.value !== playlistId)
        return false
      busy.value = true
      try {
        const ok = await window.electron.ipcRenderer.invoke('mixtape:studio-phrases', {
          playlistId,
          trackId,
          filePath,
          before,
          after
        })
        if (!ok) {
          error()
          return false
        }
        const latest = mix.tracks.value.find(
          (t) => t.id === trackId && sameRendererFilePath(t.filePath, filePath)
        )
        if (!latest || mix.mixtapePlaylistId.value !== playlistId) return false
        latest.studioPhrases = after ?? undefined
        return true
      } catch (e) {
        console.error('[mixtape] failed to save phrase annotations', e)
        error()
        return false
      } finally {
        busy.value = false
      }
    }
    if (!(await write(previous, next))) return false
    ui.pushExternalUndoStep(
      () => write(next, previous),
      () => write(previous, next)
    )
    return true
  }
  const overrides = { busy, save, outputRunning: mix.outputRunning }
  provide(phraseOverridesKey, overrides)
  return overrides
}
