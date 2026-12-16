import { computed, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { getTransposedKey, normalizePitchSemitones } from '@shared/keyDisplay'
import type { HorizontalBrowseDeckKey } from '@shared/horizontalBrowseTransport'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { useHorizontalBrowseAudioEditController } from './useHorizontalBrowseAudioEditController'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { t } from '@renderer/utils/translate'

type Deck = HorizontalBrowseDeckKey
type Edit = ReturnType<typeof useHorizontalBrowseAudioEditController>
type Params = {
  edit: Edit
  editMode: Readonly<Ref<boolean>>
  song: (deck: Deck) => ISongInfo | null
  rate: (deck: Deck) => number
  locked: (deck: Deck) => boolean
  send: (deck: Deck, file: string, semitones: number, original: boolean) => Promise<void>
}

function useDeckPitch(deck: Deck, params: Params) {
  const runtime = useRuntimeStore()
  const edit = params.edit
  const editing = computed(() => deck === 'top' && params.editMode.value && edit.writable.value)
  const auditionPitch = ref(0)
  const held = ref(false)
  const file = computed(() => params.song(deck)?.filePath || '')
  const style = computed(() =>
    runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
  )
  const amount = computed(() =>
    editing.value ? edit.session.pitchSemitones.value : auditionPitch.value
  )
  const originalKey = computed(() =>
    editing.value ? edit.sourceKey.value : params.song(deck)?.key || ''
  )
  const sourceLabel = computed(() => getTransposedKey(originalKey.value, 0, style.value))
  const playingOffset = computed(() => {
    if (held.value) return 0
    const rate = editing.value || params.locked(deck) ? 1 : params.rate(deck)
    return amount.value + (rate > 0 ? 12 * Math.log2(rate) : 0)
  })
  const resultLabel = computed(() =>
    getTransposedKey(originalKey.value, playingOffset.value, style.value)
  )
  const disabled = computed(() => !file.value || (editing.value && edit.saving.value))

  function setAmount(next: number) {
    if (disabled.value) return
    hold(false)
    if (editing.value) edit.session.setPitchSemitones(next)
    else auditionPitch.value = normalizePitchSemitones(next)
  }
  function hold(active: boolean) {
    held.value = active && !disabled.value && amount.value !== 0
    if (editing.value) edit.auditionOriginalKey.value = held.value
  }
  watch(
    file,
    (next, previous) => {
      if (!next || !sameRendererFilePath(next, previous)) {
        auditionPitch.value = 0
        hold(false)
      }
    },
    { flush: 'sync' }
  )
  watch(editing, () => {
    held.value = false
    edit.auditionOriginalKey.value = false
  })
  // Once the edit buffer is ready, its own worklet owns both pitch and original-key audition.
  const usingEditBuffer = computed(() => editing.value && edit.playback.ready.value)
  const nativeAmount = computed(() => (usingEditBuffer.value ? 0 : amount.value))
  const nativeHold = computed(() => !usingEditBuffer.value && held.value)
  watch([file, nativeAmount, nativeHold], ([path, shift, original], old) => {
    if (!shift && !original && !old?.[1] && !old?.[2]) return
    void params.send(deck, path, shift, original).catch((error: unknown) => {
      console.error('[horizontal-browse] set pitch failed', error)
    })
  })
  return {
    file,
    editing,
    amount,
    sourceLabel,
    resultLabel,
    held,
    disabled,
    setAmount,
    hold,
    canSave: computed(
      () =>
        editing.value &&
        !edit.displayPlaying.value &&
        edit.playback.ready.value &&
        edit.canSave.value &&
        !edit.saving.value
    ),
    saveDisabledHint: computed(() => {
      if (!editing.value) return ''
      if (!edit.writable.value) return t('audioEdit.readOnly')
      if (edit.saving.value) return t('audioEdit.saving')
      if (edit.displayPlaying.value) return t('audioEdit.playingLocked')
      if (!edit.playback.ready.value) return t('audioEdit.notReadyToSave')
      if (!edit.canSave.value) return t('audioEdit.noChanges')
      return ''
    }),
    save: edit.requestSave
  }
}

export const horizontalBrowsePitchKey: InjectionKey<Record<Deck, ReturnType<typeof useDeckPitch>>> =
  Symbol('horizontal-browse-pitch')

export function provideHorizontalBrowsePitch(params: Params) {
  provide(horizontalBrowsePitchKey, {
    top: useDeckPitch('top', params),
    bottom: useDeckPitch('bottom', params)
  })
}
