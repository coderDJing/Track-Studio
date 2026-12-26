import type { ISongHotCue, ISongInfo } from 'src/types/globals'
import type { Ref } from 'vue'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type { HorizontalBrowseDeckMoveTargetLibrary } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckMove'
import { useHorizontalBrowseDeckDelete } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckDelete'
import { useHorizontalBrowseHotkeys } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseHotkeys'
import { useRuntimeStore } from '@renderer/stores/runtime'

type DeckKey = HorizontalBrowseDeckKey
type CrossfaderKeyboardTarget = {
  nudgeCrossfaderByKeyboard: (direction: -1 | 1) => void
  resetCrossfaderByKeyboard: () => void
}
type EditHotCueApi = {
  usbGrid?: { active: Readonly<Ref<boolean>> }
  saving?: Readonly<Ref<boolean>>
  writable?: Readonly<Ref<boolean>>
  session: { hotCues: Ref<ISongHotCue[]> }
  setHotCue: (slot: number) => unknown
  handleSeekAndPlay: (sec: number) => Promise<unknown>
}

type UseHorizontalBrowseModeShellHotkeysParams = {
  runtime: ReturnType<typeof useRuntimeStore>
  onPlayerInteraction?: () => void
  touchDeckInteraction: (deck: DeckKey) => void
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  ejectDeckSong: (deck: DeckKey) => Promise<unknown>
  openDeckMoveDialog: (deck: DeckKey, target: HorizontalBrowseDeckMoveTargetLibrary) => void
  onTogglePlayPause: (deck: DeckKey, pressedAtMs: number) => void
  onToggleTransportSync: () => void
  onCueKeyDown: (deck: DeckKey) => boolean
  onCueKeyUp: (deck: DeckKey) => void
  onDeckHotCuePress: (deck: DeckKey, slot: number) => Promise<unknown>
  previewCue: (deck: DeckKey, slot: number) => boolean | undefined
  isEditMode: Ref<boolean>
  audioEdit: EditHotCueApi
  onJumpBar: (deck: DeckKey, direction: -1 | 1) => void
  onJumpPhrase: (deck: DeckKey, direction: -1 | 1) => void
  onJumpEditBeats: (direction: -1 | 1) => void
  faderPanel: Ref<CrossfaderKeyboardTarget | null>
  onNavigateEditSong: (direction: -1 | 1) => void
  guardSongContextChange: (action: () => unknown | Promise<unknown>) => boolean
}

export const useHorizontalBrowseModeShellHotkeys = (
  params: UseHorizontalBrowseModeShellHotkeysParams
) => {
  const { deleteDeckSong } = useHorizontalBrowseDeckDelete({
    runtime: params.runtime,
    getDeckSong: params.resolveDeckSong,
    ejectDeckSong: params.ejectDeckSong
  })

  const openMoveDialog = (deck: DeckKey, target: HorizontalBrowseDeckMoveTargetLibrary) => {
    params.guardSongContextChange(() => {
      params.touchDeckInteraction(deck)
      params.openDeckMoveDialog(deck, target)
    })
  }

  const deleteSong = (deck: DeckKey) => {
    params.guardSongContextChange(async () => {
      params.touchDeckInteraction(deck)
      await deleteDeckSong(deck)
    })
  }

  const handleHotCueSlot = (deck: DeckKey, slot: number) => {
    if (!params.resolveDeckSong(deck)) return
    if (params.isEditMode.value && params.audioEdit.saving?.value) return
    if (params.previewCue(deck, slot)) return
    if (params.isEditMode.value && !params.audioEdit.usbGrid?.active.value && deck === 'top') {
      const existingCue = params.audioEdit.session.hotCues.value.find((item) => item.slot === slot)
      if (!existingCue) {
        if (params.audioEdit.writable?.value === false) return
        params.audioEdit.setHotCue(slot)
        return
      }
      void params.audioEdit.handleSeekAndPlay(Number(existingCue.sec))
      return
    }
    void params.onDeckHotCuePress(deck, slot)
  }

  const handleJumpPhrase = (deck: DeckKey, direction: -1 | 1) => {
    if (params.isEditMode.value && params.audioEdit.saving?.value) return
    params.onJumpPhrase(deck, direction)
  }

  useHorizontalBrowseHotkeys({
    runtime: params.runtime,
    onPlayerInteraction: params.onPlayerInteraction,
    onTogglePlayPause: params.onTogglePlayPause,
    onToggleTransportSync: params.onToggleTransportSync,
    onCueKeyDown: params.onCueKeyDown,
    onCueKeyUp: params.onCueKeyUp,
    onHotCueSlot: handleHotCueSlot,
    onJumpBar: params.onJumpBar,
    onJumpPhrase: handleJumpPhrase,
    onJumpEditBeats: params.onJumpEditBeats,
    onMoveToFilter: (deck) => openMoveDialog(deck, 'FilterLibrary'),
    onMoveToCurated: (deck) => openMoveDialog(deck, 'CuratedLibrary'),
    onDelete: deleteSong,
    onNudgeCrossfader: (direction) => params.faderPanel.value?.nudgeCrossfaderByKeyboard(direction),
    onResetCrossfader: () => params.faderPanel.value?.resetCrossfaderByKeyboard(),
    onNavigateEditSong: params.onNavigateEditSong
  })
}
