// Use the same transport keys in the shortcut reference, menus and window input handler.
export const transportKeys = { play: 'Space', previous: '[', next: ']' } as const

type ShortcutRow = { label: string; chords: string[]; hint?: string }
type ShortcutGroup = { title: string; rows: ShortcutRow[] }

export const mashupChord = 'Mod+Shift+M'
export const rangeShortcut = 'Mod+L'
export const stemShortcutKinds = [
  'drums',
  'bass',
  'inst',
  'vocal',
  'instrumental',
  'rhythm'
] as const
export function stemChord(index: number) {
  return 'Alt+' + (index + 1)
}

export const undoChord = 'Mod+Z'

export const redoChords = (isMac: boolean) =>
  isMac ? ['Mod+Shift+Z', 'Mod+Y'] : ['Mod+Y', 'Mod+Shift+Z']

export const getMixtapeShortcutGroups = (isMac: boolean, stemMode: boolean): ShortcutGroup[] => [
  {
    title: 'mixtape.shortcuts.timeline',
    rows: [
      { label: 'mixtape.shortcuts.play', chords: [transportKeys.play] },
      { label: 'mixtape.shortcuts.zoom', chords: ['＋', '−'], hint: 'mixtape.shortcuts.seekFocus' },
      { label: 'mixtape.shortcuts.fit', chords: ['0'], hint: 'mixtape.shortcuts.seekFocus' },
      { label: 'mixtape.shortcuts.follow', chords: ['F'], hint: 'mixtape.shortcuts.seekFocus' },
      {
        label: 'mixtape.shortcuts.seekBar',
        chords: ['←', '→'],
        hint: 'mixtape.shortcuts.seekFocus'
      },
      { label: 'mixtape.shortcuts.seekEightBars', chords: ['Shift+←', 'Shift+→'] },
      {
        label: 'mixtape.shortcuts.jumpTransition',
        chords: [transportKeys.previous, transportKeys.next],
        hint: 'mixtape.shortcuts.overlapHint'
      },
      {
        label: 'mixtape.libraryFit.menu',
        chords: [mashupChord],
        hint: 'mixtape.libraryFit.shortcutHint'
      },
      { label: 'mixtape.shortcuts.undo', chords: [undoChord] },
      {
        label: 'mixtape.shortcuts.redo',
        chords: redoChords(isMac),
        hint: 'mixtape.shortcuts.redoHint'
      },
      {
        label: 'mixtape.shortcuts.multiSelect',
        chords: ['Mod+Click'],
        hint: 'mixtape.shortcuts.positionOnly'
      },
      {
        label: 'mixtape.shortcuts.marquee',
        chords: ['Drag'],
        hint: 'mixtape.shortcuts.positionOnly'
      },
      { label: 'mixtape.shortcuts.ripple', chords: ['Shift+Drag'] },
      { label: 'mixtape.shortcuts.pan', chords: ['Shift+Wheel'] },
      { label: 'mixtape.shortcuts.cancelLoop', chords: ['Esc'] },
      {
        label: stemMode ? 'mixtape.shortcuts.moveHandoff' : 'mixtape.shortcuts.moveLowHandoff',
        chords: ['←', '→'],
        hint: stemMode ? 'mixtape.shortcuts.handoffFocus' : 'mixtape.shortcuts.lowHandoffFocus'
      }
    ]
  },
  {
    title: 'mixtape.sampleParam',
    rows: [
      {
        label: 'mixtape.sampleCopyFull',
        chords: [rangeShortcut],
        hint: 'mixtape.shortcuts.rangeFocus'
      },
      ...stemShortcutKinds.map((kind, index) => ({
        label: 'mixtape.sampleSources.' + kind,
        chords: [stemChord(index)]
      })),
      { label: 'mixtape.sampleLink.duplicate', chords: ['Mod+D'] },
      { label: 'mixtape.sampleLink.key', chords: ['L'] },
      { label: 'mixtape.shortcuts.copySample', chords: ['Mod+C'] },
      { label: 'mixtape.shortcuts.cutSample', chords: ['Mod+X'] },
      {
        label: 'mixtape.shortcuts.pasteSample',
        chords: ['Mod+V'],
        hint: 'mixtape.shortcuts.seekFocus'
      }
    ]
  },
  {
    title: 'mixtape.shortcuts.envelope',
    rows: [
      { label: 'mixtape.shortcuts.level', chords: ['↑', '↓'] },
      { label: 'mixtape.shortcuts.fineLevel', chords: ['Shift+↑', 'Shift+↓'] },
      { label: 'mixtape.shortcuts.deletePoint', chords: ['Delete', 'Backspace'] },
      { label: 'mixtape.shortcuts.fineDrag', chords: ['Shift+Drag'] },
      { label: 'mixtape.shortcuts.unsnap', chords: ['Alt+Drag'] },
      { label: 'mixtape.shortcuts.reselect', chords: ['Mod+Drag'] },
      { label: 'mixtape.shortcuts.cancelEdit', chords: ['Esc'] }
    ]
  },
  {
    title: 'mixtape.shortcuts.grid',
    rows: [
      { label: 'mixtape.shortcuts.preview', chords: [transportKeys.play] },
      { label: 'mixtape.shortcuts.skipFour', chords: ['←', '→'] },
      { label: 'mixtape.shortcuts.confirmBpm', chords: ['Enter'] }
    ]
  },
  {
    title: 'mixtape.shortcuts.dialogs',
    rows: [
      { label: 'mixtape.shortcuts.export', chords: ['Enter', 'E'] },
      { label: 'mixtape.shortcuts.cancelExport', chords: ['Esc'] },
      { label: 'mixtape.shortcuts.closeDialog', chords: ['Esc'] }
    ]
  }
]
