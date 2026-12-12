import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { sectionPhraseRoles } from '@shared/mixtapePhraseRoles'
import type { SongStructureSection } from '@shared/songStructure'
import confirmDialog from '@renderer/components/confirmDialog'
import { useMixtapePreviewOutput } from './useMixtapePreviewOutput'
import type { useMixtape } from '../useMixtape'

import { createTransportR3Source } from './timelineTransportR3Source'

type Mix = Pick<
  ReturnType<typeof useMixtape>,
  | 'tracks'
  | 'mixtapePlaylistId'
  | 'transitionAudio'
  | 'transportPlaying'
  | 'transportDecoding'
  | 'outputDialogVisible'
  | 't'
>
type Section = Pick<SongStructureSection, 'kind' | 'startSec' | 'endSec'>

export function useOrderTrackPreview(
  mix: Mix,
  visible: Ref<boolean>,
  notify: (message: string) => void
) {
  const activeId = ref(''),
    loading = ref(false)
  let generation = 0
  const activePitch = ref(0)
  let shifted: Awaited<ReturnType<typeof createTransportR3Source>> | undefined
  let player: AudioBufferSourceNode | undefined

  const audio = shallowRef<{ buffer: AudioBuffer; sections: Section[] } | null>(null)
  let destination: AudioNode | undefined
  let startedAt = 0

  const routing = useMixtapePreviewOutput(visible, mix.t, stop, notify)

  function stop() {
    generation++
    activePitch.value = 0
    activeId.value = ''
    loading.value = false
    audio.value = null
    if (shifted) {
      shifted.onended = null
      shifted.disconnect()
      shifted = undefined
    }
    destination = undefined
    disconnectPlayer()
    routing.release()
  }

  function disconnectPlayer() {
    if (player) {
      player.onended = null
      player.stop()
      player.disconnect()
      player = undefined
    }
  }

  function position() {
    if ((!player && !shifted) || !audio.value || !destination) return 0
    return Math.min(
      audio.value.buffer.duration,
      Math.max(0, destination.context.currentTime - startedAt)
    )
  }

  function seek(seconds: number) {
    if (!Number.isFinite(seconds) || !destination || !audio.value) return
    const buffer = audio.value.buffer
    const offset = Math.max(0, seconds)
    if (offset >= buffer.duration) {
      stop()
      return
    }
    if (shifted) {
      shifted.seekTo(offset)
      startedAt = destination.context.currentTime - offset
      return
    }
    disconnectPlayer()
    const context = destination.context
    const source = context.createBufferSource()
    source.buffer = buffer
    player = source
    source.onended = () => {
      if (player !== source) return
      source.disconnect()
      player = undefined
      stop()
    }
    source.connect(destination)
    startedAt = context.currentTime - offset
    source.start(0, offset)
  }

  function toggle(id: string, pitch = 0) {
    const track = mix.tracks.value.find((item) => item.id === id)
    if (track) return toggleSource(track, pitch)
  }

  async function toggleSource(track: { id: string; title: string; filePath: string }, pitch = 0) {
    const { id, filePath } = track
    const same = activeId.value === id && activePitch.value === pitch
    stop()
    if (same || !visible.value || mix.outputDialogVisible.value) return
    if (!filePath) return
    const deviceId = routing.device.value.id
    let openingDevice = Boolean(deviceId)
    const token = generation
    const current = () => token === generation
    activePitch.value = pitch
    activeId.value = id
    loading.value = true
    try {
      if (!deviceId && (mix.transportPlaying.value || mix.transportDecoding.value)) {
        const choice = await confirmDialog({
          title: mix.t('mixtape.orderAudition.outputTitle'),
          content: [
            mix.t(
              pitch ? 'mixtape.harmonicOrder.pitchOutput' : 'mixtape.orderAudition.outputHint',
              { title: track.title }
            )
          ],
          confirmText: mix.t(
            pitch ? 'mixtape.harmonicOrder.playPitch' : 'mixtape.orderAudition.play'
          ),
          cancelText: mix.t('common.cancel')
        })
        if (!current()) return
        if (choice !== 'confirm') {
          stop()
          return
        }
      }
      const route = deviceId ? await routing.open(deviceId, current) : mix.transitionAudio.output()
      if (!route || !current()) return
      openingDevice = false
      const { context, output } = route
      const [buffer, sections] = await Promise.all([
        mix.transitionAudio.readOriginalAudio(filePath),
        window.electron.ipcRenderer.invoke('mixtape:library-structure', filePath) as Promise<
          Section[]
        >,
        context.resume()
      ])
      if (!current()) return
      const drop = sections.find(
        (s) =>
          sectionPhraseRoles(s.kind).backing === 'drop' &&
          s.startSec >= 0 &&
          s.startSec < buffer.duration
      )
      audio.value = { buffer, sections }
      destination = output
      const offset = drop?.startSec ?? buffer.duration / 3
      if (pitch) {
        const source = await createTransportR3Source(context, buffer, undefined, {
          pitchSemitones: pitch,
          masterTempo: true
        })
        if (!current()) {
          source.disconnect()
          return
        }
        shifted = source
        source.connect(output)
        source.onended = () => {
          if (current()) stop()
        }
        await source.prepareStart?.(offset)
        if (!current()) return
        startedAt = context.currentTime - offset
        await source.start(context.currentTime, offset)
        if (!current()) return
      } else seek(offset)
      loading.value = false
    } catch (error) {
      if (!current()) return
      stop()
      console.error('[mixtape] Song order preview failed', error)
      notify(
        mix.t(
          openingDevice || (deviceId && !routing.available.value)
            ? 'mixtape.orderAudition.deviceLost'
            : 'mixtape.orderAudition.failed',
          { title: track.title }
        )
      )
    }
  }
  watch([visible, mix.mixtapePlaylistId, mix.outputDialogVisible], stop, { flush: 'sync' })
  watch(
    () => mix.transportPlaying.value || mix.transportDecoding.value,
    (playing) => {
      if (playing && !routing.device.value.id) stop()
    },
    { flush: 'sync' }
  )
  watch(
    () =>
      [activeId.value, mix.tracks.value.find((t) => t.id === activeId.value)?.filePath] as const,
    ([id, path], [oldId, previous]) => {
      if (id && id === oldId && path !== previous) stop()
    },
    { flush: 'sync' }
  )

  onScopeDispose(stop)
  return {
    activeId,
    activePitch,
    loading,
    audio,
    position,
    seek,
    toggle,
    toggleSource,
    stop,
    routing
  }
}
