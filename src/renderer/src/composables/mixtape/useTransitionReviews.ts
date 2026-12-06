import { shallowRef, ref, watch } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import type { TransitionReviewRequest } from '@shared/mixtapeTransitionReviews'

export function useTransitionReviews(
  mix: ReturnType<typeof useMixtape>,
  record: MixtapeGainEnvelopeEditor['pushExternalUndoStep'],
  notify: (s: string) => void
) {
  const marked = shallowRef(new Set<string>()),
    busy = ref(false),
    ready = ref(false),
    only = ref(false)
  let version = 0
  const has = (ids: readonly string[]) => marked.value.has(JSON.stringify(ids))
  async function request(playlistId: string, change?: TransitionReviewRequest['change']) {
    const ticket = ++version
    busy.value = true
    try {
      const rows: string[][] = await window.electron.ipcRenderer.invoke(
        'mixtape:transition-reviews',
        { playlistId, change }
      )
      if (ticket !== version || playlistId !== mix.mixtapePlaylistId.value) return false
      marked.value = new Set(rows.map((ids) => JSON.stringify(ids)))
      ready.value = true
      return true
    } catch (error) {
      if (ticket === version) {
        console.error('[mixtape] transition reviews unavailable', error)
        ready.value = false
        notify(mix.t('mixtape.review.failed'))
      }
      return false
    } finally {
      if (ticket === version) busy.value = false
    }
  }
  function reload() {
    const id = mix.mixtapePlaylistId.value
    if (id && !busy.value) void request(id)
  }
  watch(
    mix.mixtapePlaylistId,
    (id) => {
      version++
      busy.value = false
      ready.value = false
      only.value = false
      marked.value = new Set()
      if (id) void request(id)
    },
    { immediate: true, flush: 'sync' }
  )
  async function toggle(ids: string[]) {
    const project = mix.mixtapePlaylistId.value,
      desired = !has(ids)
    async function set(mark: boolean) {
      if (
        project !== mix.mixtapePlaylistId.value ||
        busy.value ||
        !ready.value ||
        has(ids) === mark
      )
        return false
      return request(project, { ids, marked: mark })
    }
    if (await set(desired))
      record(
        () => set(!desired),
        () => set(desired)
      )
  }
  return { marked, busy, ready, only, has, toggle, reload }
}
export type TransitionReviews = ReturnType<typeof useTransitionReviews>
