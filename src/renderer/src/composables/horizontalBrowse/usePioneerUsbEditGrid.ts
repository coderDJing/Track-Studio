import { computed, ref, shallowRef, watch, type InjectionKey, type Ref } from 'vue'
import {
  editUsbGrid,
  nearestUsbBeat,
  UsbTapTempo,
  type UsbGrid,
  type UsbGridSnapshot,
  type UsbGridCommand
} from '@shared/pioneerUsbGrid'
import { createSongBeatGridMapV2FromRekordboxEntries } from '@shared/songBeatGridMapV2'
import { hasDjFrkbAnalysisField } from '@shared/djFrkbAnalysis'
import { isEditablePioneerUsbSong, editPioneerUsbSong } from '@renderer/utils/pioneerUsbEditing'
import { t } from '@renderer/utils/translate'
import type { ISongInfo } from 'src/types/globals'

type Params = {
  song: Ref<ISongInfo | null>
  isEditMode: Readonly<Ref<boolean>>
  nativeSeconds: Readonly<Ref<number>>
}
export const usbEditGridKey: InjectionKey<ReturnType<typeof usePioneerUsbEditGrid>> =
  Symbol('usbEditGrid')

// The edit-mode controller owns save, navigation and leave decisions. Keep the
// device's original tuples and replayable edits separate from local audio clips.
export function usePioneerUsbEditGrid(params: Params, saving: Ref<boolean>) {
  const source = shallowRef<UsbGridSnapshot>(),
    preview = shallowRef<UsbGrid>()
  const commands = shallowRef<UsbGridCommand[]>([]),
    cursor = ref(0)
  const range = ref<number>(),
    draft = ref<string>()
  const error = ref(''),
    loading = ref(false)
  const key = computed(() => {
    const song = params.song.value,
      usb = song?.pioneerUsbSource
    return song &&
      isEditablePioneerUsbSong(song) &&
      !hasDjFrkbAnalysisField(song, 'grid') &&
      usb &&
      usb.libraryType !== 'engineLibrary'
      ? JSON.stringify([usb.rootPath, usb.usbUuid, usb.libraryType, usb.trackId, song.filePath])
      : ''
  })
  const active = computed(() => !!key.value && params.isEditMode.value)
  const dirty = computed(() => cursor.value > 0)
  const ready = computed(() => active.value && !!source.value && !loading.value && !saving.value)
  const position = () =>
    Math.max(
      0,
      Math.min(preview.value?.durationMs ?? 0, Math.round(params.nativeSeconds.value * 1000))
    )
  const bpm = computed(() => {
    const rows = preview.value?.entries
    return (
      draft.value ??
      (rows ? rows[nearestUsbBeat(rows, range.value ?? position())].bpm.toFixed(2) : '')
    )
  })
  const gridMap = computed(() =>
    createSongBeatGridMapV2FromRekordboxEntries(preview.value?.entries ?? [])
  )
  let tap = new UsbTapTempo()
  const anchors: (number | undefined)[] = []
  const beforeLoadFlushes = new Set<(filePath?: string) => Promise<void> | null>()
  let generation = 0
  function registerBeforeLoad(callback: (filePath?: string) => Promise<void> | null) {
    beforeLoadFlushes.add(callback)
    return () => {
      beforeLoadFlushes.delete(callback)
    }
  }
  function discard() {
    preview.value = source.value
    cursor.value = 0
    commands.value = []
    range.value = undefined
    draft.value = undefined
    tap = new UsbTapTempo()
    error.value = ''
  }
  function reset() {
    generation++
    source.value = undefined
    loading.value = false
    discard()
  }
  async function load() {
    const song = params.song.value
    if (!active.value || !song?.pioneerUsbSource || dirty.value) return
    const token = ++generation
    loading.value = true
    error.value = ''
    try {
      const flushes = [...beforeLoadFlushes]
        .map((callback) => callback(song.filePath))
        .filter((item): item is Promise<void> => Boolean(item))
      if (flushes.length) {
        await Promise.all(flushes)
        if (token !== generation) return
      }
      const snapshot = (await window.electron.ipcRenderer.invoke(
        'pioneer-device-library:inspect-grid',
        { ...song.pioneerUsbSource },
        song.filePath
      )) as UsbGridSnapshot
      if (token !== generation) return
      source.value = snapshot
      discard()
    } catch (e) {
      if (token === generation) error.value = e instanceof Error ? e.message : String(e)
    } finally {
      if (token === generation) loading.value = false
    }
  }
  watch(
    [key, params.isEditMode],
    ([id, editing], previous) => {
      if (id !== previous?.[0] || (!editing && !dirty.value)) reset()
      if (editing && id && !source.value) void load()
    },
    { immediate: true }
  )
  function apply(command: UsbGridCommand) {
    if (!preview.value || !ready.value) return
    try {
      error.value = ''
      if (cursor.value >= 128 || (cursor.value + 1) * source.value!.entries.length > 5000000)
        throw new Error(t('pioneerUsb.grid.limit'))
      const prev = preview.value
      const startIndex =
        command.rangeMs !== undefined ? nearestUsbBeat(prev.entries, command.rangeMs) : -1
      const next = editUsbGrid(prev, command)
      commands.value = [...commands.value.slice(0, cursor.value), command]
      cursor.value++
      preview.value = next
      if (command.type === 'range') {
        range.value = Math.max(0, Math.min(next.durationMs, command.rangeMs ?? 0))
      } else if (
        (command.type === 'shift' || command.type === 'align') &&
        command.rangeMs !== undefined
      ) {
        if (startIndex <= 0) {
          range.value = undefined
        } else {
          const shiftedBeat = next.entries[startIndex]
          range.value = shiftedBeat
            ? Math.max(0, Math.min(next.durationMs, shiftedBeat.timeMs))
            : undefined
        }
      }
      anchors[cursor.value] = range.value
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
    }
  }
  function step(delta: number) {
    if (!source.value || !ready.value) return
    const count = cursor.value + delta
    if (count < 0 || count > commands.value.length) return
    const history = commands.value.slice(0, count)
    preview.value = history.reduce<UsbGrid>(editUsbGrid, source.value)
    cursor.value = count
    range.value = anchors[count]
    draft.value = undefined
    error.value = ''
  }
  const point = () => ({ positionMs: position(), rangeMs: range.value })
  async function save() {
    const song = params.song.value,
      original = source.value
    if (!song || !original || !active.value || !dirty.value) return false
    const token = generation
    const result = await editPioneerUsbSong(song, {
      kind: 'shift-grid',
      offsetMs: 0,
      plan: { revision: original.revision, commands: commands.value.slice(0, cursor.value) }
    })
    if (!result || token !== generation) return false
    source.value = undefined
    cursor.value = 0
    commands.value = []
    range.value = undefined
    await load()
    return true
  }
  return {
    filePath: computed(() => params.song.value?.filePath),
    active,
    dirty,
    ready,
    loading,
    preview,
    gridMap,
    bpm,
    error,
    save,
    load,
    registerBeforeLoad,
    reset,
    discard,
    range,
    canUndo: computed(() => ready.value && dirty.value),
    canRedo: computed(() => ready.value && cursor.value < commands.value.length),
    undo: () => step(-1),
    redo: () => step(1),
    align: () => apply({ ...point(), type: 'align' }),
    density: (type: 'double' | 'half') => apply({ ...point(), type }),
    spacing: (direction: number) => apply({ ...point(), type: 'spacing', deltaMs: -direction }),
    shift: (delta: number) =>
      apply({
        ...point(),
        type: 'shift',
        deltaMs: Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta)))
      }),
    updateBpm: (value: string) => {
      draft.value = value
    },
    blurBpm: () => {
      if (draft.value === undefined) return
      const trimmed = draft.value.trim()
      draft.value = undefined
      if (!trimmed) return
      const value = Number(trimmed)
      if (!Number.isFinite(value) || value < 40 || value >= 500) return
      if (value !== Number(bpm.value)) apply({ ...point(), type: 'bpm', bpm: value })
    },
    tap: () => {
      const value = tap.tap(performance.now())
      if (value !== null) apply({ ...point(), type: 'tap', bpm: value })
    },
    whole: () => {
      range.value = undefined
    },
    split: () => apply({ type: 'range', positionMs: position(), rangeMs: position() })
  }
}
