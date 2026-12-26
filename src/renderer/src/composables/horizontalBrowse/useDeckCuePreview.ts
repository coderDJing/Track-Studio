import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  reactive,
  ref,
  watch,
  type InjectionKey,
  type Ref
} from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { generateCues } from '@shared/cueGenerator'
import { tagCueOwnership } from '@shared/cueOwnership'
import { useCueTemplates } from '@renderer/composables/cueTemplates/useCueTemplates'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { applyCueTemplate, cuePreviewSignature } from '@renderer/utils/applyCueTemplate'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { t } from '@renderer/utils/translate'
import type { HorizontalBrowseModeShellWaveformStackModel as StackModel } from '@renderer/components/horizontalBrowseModeShellWaveformStackTypes'
import { useHorizontalBrowsePhraseTimeline } from './horizontalBrowsePhraseTimeline'
import type { HorizontalBrowseDeckKey as Deck } from './horizontalBrowseNativeTransport'
import { horizontalBrowseDeckLayoutKey } from './horizontalBrowseModeShellTypes'

const matchingDrop = (drops: readonly number[], sec: number) =>
  drops.findIndex((time) => Math.abs(time - sec) < 0.001)

type PreviewModel = Pick<
  StackModel,
  | 'isEditMode'
  | 'topDeckVisibleDurationSeconds'
  | 'bottomDeckDurationSeconds'
  | 'topDeckVisibleCurrentSeconds'
  | 'deckQuantizeEnabled'
  | 'resolveDeckMarkerPlacementSeconds'
  | 'handleDeckSectionSeekPlay'
  | 'handleDeckPlayheadSeek'
> & {
  audioEdit: Pick<
    StackModel['audioEdit'],
    'session' | 'writable' | 'saving' | 'saveOpen' | 'leaveOpen' | 'applyCueBatch'
  >
}

export function useDeckCuePreview(
  model: PreviewModel,
  deck: Deck,
  source: Readonly<Ref<ISongInfo | null>>,
  shiftActive: () => boolean,
  focus: () => void
) {
  const runtime = useRuntimeStore()
  const { templates, selectTemplate, lastId, defaultId } = useCueTemplates()
  const edit = model.audioEdit
  const top = deck === 'top'
  const single = computed(() => top && model.isEditMode.value)
  const opened = ref(false)
  const busy = ref(false)
  const managing = ref(false)
  const error = ref('')
  const manual = ref<number[]>()
  const excluded = ref<string[]>([])
  const selected = ref('')
  const deckList = computed(() => {
    const decks = runtime.horizontalBrowseDecks
    return top ? decks.topSongListUUID : decks.bottomSongListUUID
  })
  const blocked = computed(() => {
    if (!source.value?.filePath) return t('deckCues.noTrack')
    if (
      source.value.externalLibraryKind ||
      isRekordboxExternalPlaybackSource(deckList.value, source.value)
    ) {
      return t('deckCues.external')
    }
    if (single.value && !edit.writable.value) return t('deckCues.readOnly')
    if (single.value && shiftActive()) return t('deckCues.shiftActive')
    if (single.value && (edit.saving.value || edit.saveOpen.value || edit.leaveOpen.value)) {
      return t('deckCues.busy')
    }
    return ''
  })
  const template = computed(
    () =>
      templates.value.find((item) => item.id === selected.value) ??
      templates.value.find((item) => item.id === defaultId.value) ??
      templates.value[0]
  )
  const duration = top ? model.topDeckVisibleDurationSeconds : model.bottomDeckDurationSeconds
  const clips = computed(() =>
    single.value && edit.session.hasEdits.value ? edit.session.clips.value : undefined
  )
  // Project the same read-only rail as the overview. The editing grid is used for
  // offsets only, so it cannot invalidate the original analysis during audition.
  const timeline = useHorizontalBrowsePhraseTimeline({
    song: () => source.value,
    durationSeconds: () => duration.value,
    audioEditClips: () => clips.value
  })
  const song = computed(() => {
    const track = source.value
    if (!track || !single.value) return track
    return {
      ...track,
      hotCues: edit.session.hotCues.value,
      memoryCues: edit.session.memoryCues.value,
      beatGridMap: edit.session.gridBinding.read() ?? undefined
    }
  })
  const result = computed(() => {
    if (!opened.value || !song.value || !template.value) return null
    return generateCues({
      song: song.value,
      template: template.value,
      sections: timeline.value.sections,
      durationSec: duration.value,
      drops: manual.value,
      excluded: excluded.value
    })
  })
  const trialSongs = computed(() => {
    if (!song.value || !managing.value) return []
    const decks = runtime.horizontalBrowseDecks
    const list = top ? decks.topSongListData : decks.bottomSongListData
    const first = song.value
    return [
      first,
      ...list.filter(
        (item) =>
          !sameRendererFilePath(item.filePath, first.filePath) || item.setItemId !== first.setItemId
      )
    ]
  })
  const drops = computed(() => result.value?.drops ?? [])
  const count = computed(
    () => result.value?.rows.filter((row) => row.status === 'ready').length ?? 0
  )
  const canApply = computed(() => !!count.value && !busy.value && !blocked.value && !managing.value)
  let generation = 0
  let sourceSignature: Promise<string | null> | null = null
  const close = () => {
    generation++
    sourceSignature = null
    opened.value = false
    managing.value = false
    manual.value = undefined
    excluded.value = []
    error.value = ''
  }
  const open = () => {
    if (opened.value || blocked.value || busy.value || !source.value) return
    if (!single.value) {
      sourceSignature = cuePreviewSignature(source.value.filePath).catch(() => null)
    }
    selected.value = lastId.value
    opened.value = true
    focus()
  }
  const choose = (id: string) => {
    if (busy.value) return
    selected.value = id
    selectTemplate(id)
    excluded.value = []
    error.value = ''
  }
  const toggleCue = (id: string) => {
    if (busy.value) return
    excluded.value = excluded.value.includes(id)
      ? excluded.value.filter((value) => value !== id)
      : [...excluded.value, id]
    error.value = ''
  }
  const changeDrop = (sec: number, removeExisting: boolean) => {
    if (!opened.value || busy.value || !Number.isFinite(sec) || sec < 0 || sec >= duration.value)
      return
    const index = matchingDrop(drops.value, sec)
    if (index >= 0 && !removeExisting) return
    manual.value =
      index < 0
        ? [...drops.value, sec].sort((a, b) => a - b)
        : drops.value.filter((_, i) => i !== index)
    error.value = ''
    focus()
  }
  const addAtPlayhead = () => {
    if (!single.value) {
      changeDrop(model.resolveDeckMarkerPlacementSeconds(deck), false)
      return
    }
    const sec = model.topDeckVisibleCurrentSeconds.value
    changeDrop(model.deckQuantizeEnabled.top ? edit.session.snapPlanSec(sec) : sec, false)
  }
  // Consume all slot keys in preview, including empty slots. Falling through would
  // run the normal trigger, which writes a Cue when the slot is empty.
  const previewSlot = (slot: number) => {
    if (!opened.value) return false
    const cue = result.value?.hotCues.find((item) => item.slot === slot)
    if (cue && !managing.value && !busy.value) model.handleDeckSectionSeekPlay(deck, cue.sec)
    return true
  }
  const apply = async () => {
    const track = song.value
    const preview = result.value
    if (!track || !preview || !canApply.value) return
    const token = generation
    error.value = ''
    busy.value = true
    try {
      if (single.value) {
        if (!edit.applyCueBatch(tagCueOwnership(preview))) {
          error.value = t('deckCues.changed')
          return
        }
      } else {
        // The standard Cue update events patch both loaded decks, only after commit.
        const signature = await sourceSignature
        if (generation !== token) return
        if (!signature) {
          error.value = t('deckCues.changed')
          return
        }
        await applyCueTemplate(track, preview, signature)
      }
      if (generation === token) close()
    } catch (cause) {
      if (generation === token) {
        const message = cause instanceof Error ? cause.message : String(cause)
        error.value = t(
          /Cue preview changed|Library changed|Stale audio data/.test(message)
            ? 'deckCues.changed'
            : 'deckCues.writeFailed'
        )
      }
    } finally {
      busy.value = false
    }
  }
  watch(
    [() => source.value?.filePath, () => source.value?.setItemId, model.isEditMode, blocked, clips],
    () => {
      if (opened.value) close()
    },
    { flush: 'sync' }
  )
  return reactive({
    opened,
    single,
    busy,
    error,
    managing,
    blocked,
    template,
    templates,
    trialSongs,
    song,
    clips,
    result,
    count,
    canApply,
    drops,
    focus,
    open,
    choose,
    close,
    apply,
    toggleCue,
    previewSlot,
    addAtPlayhead,
    toggleDrop: (sec: number) => changeDrop(sec, true),
    hasDrop: (sec: number) => matchingDrop(drops.value, sec) >= 0,
    audition: (sec: number) => model.handleDeckSectionSeekPlay(deck, sec),
    seek: (sec: number) => model.handleDeckPlayheadSeek(deck, sec)
  })
}

export type DeckCuePreview = ReturnType<typeof useDeckCuePreview>
export const deckCuePreviewsKey: InjectionKey<Record<Deck, DeckCuePreview>> =
  Symbol('deckCuePreviews')

export function useDeckCuePreviews(
  model: StackModel,
  topSong: Readonly<Ref<ISongInfo | null>>,
  shiftActive: () => boolean
) {
  const runtime = useRuntimeStore()
  let focused: Deck = 'top'
  const previews = {
    top: useDeckCuePreview(model, 'top', topSong, shiftActive, () => {
      focused = 'top'
    }),
    bottom: useDeckCuePreview(model, 'bottom', model.bottomDeckSong, shiftActive, () => {
      focused = 'bottom'
    })
  }
  provide(deckCuePreviewsKey, previews)
  const layout = inject(horizontalBrowseDeckLayoutKey, null)
  if (layout)
    watch(layout, (mode) => {
      if (mode === 'expanded') return
      previews.top.close()
      previews.bottom.close()
    })
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.key !== 'Escape' ||
      event.repeat ||
      event.isComposing ||
      event.defaultPrevented ||
      runtime.openConfirmDialogCount ||
      previews.top.managing ||
      previews.bottom.managing
    )
      return
    const target = previews[focused].opened
      ? previews[focused]
      : focused === 'top'
        ? previews.bottom
        : previews.top
    if (!target.opened || target.busy) return
    event.preventDefault()
    event.stopImmediatePropagation()
    target.close()
  }
  onMounted(() => window.addEventListener('keydown', onKeyDown, true))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown, true))
  return previews
}
