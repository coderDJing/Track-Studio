// Use the same transport keys in the shortcut reference, menus and window input handler.
export const transportKeys = {
  play: 'Space',
  previous: 'Mod+←',
  next: 'Mod+→',
  start: '[',
  end: ']'
} as const
export function studioTransportKey(
  e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'key' | 'code'>
) {
  if (e.shiftKey || e.altKey) return
  if (e.ctrlKey || e.metaKey) {
    if (e.ctrlKey && e.metaKey) return
    if (e.key === 'ArrowLeft') return 'previous'
    if (e.key === 'ArrowRight') return 'next'
    return
  }
  if (e.key === 'Home') return 'home'
  if (e.key === 'End') return 'endOfMix'
  if (e.key === 'Escape') return 'center'
  if (e.key === transportKeys.start || e.code === 'BracketLeft') return 'start'
  if (e.key === transportKeys.end || e.code === 'BracketRight') return 'end'
}

type ShortcutRow = { label: string; chords: string[]; hint?: string }
type ShortcutGroup = { title: string; rows: ShortcutRow[] }

export const trackFxKeys = {
  KeyF: 'filter',
  KeyE: 'echo',
  KeyR: 'reverb',
  KeyW: 'scratch'
} as const
export const trackCurveKeys = {
  KeyV: 'volume',
  KeyH: 'high',
  KeyK: 'mid',
  KeyL: 'low'
} as const

export const sampleCurveKeys = {
  KeyV: 'volume',
  KeyF: 'filter',
  KeyH: 'high',
  KeyK: 'mid',
  KeyL: 'low',
  KeyE: 'echo',
  KeyR: 'reverb'
} as const
export const markerShortcut = 'F8'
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
  return 'Mod+' + (index + 1)
}

export const undoChord = 'Mod+Z'

export const redoChords = (isMac: boolean) =>
  isMac ? ['Mod+Shift+Z', 'Mod+Y'] : ['Mod+Y', 'Mod+Shift+Z']

export const getMixtapeShortcutGroups = (isMac: boolean, stemMode: boolean): ShortcutGroup[] => [
  {
    title: 'mixtape.shortcuts.timeline',
    rows: [
      { label: 'mixtape.shortcuts.play', chords: [transportKeys.play] },
      { label: 'mixtape.studio.jumpStart', chords: ['Home'] },
      { label: 'mixtape.studio.jumpEnd', chords: ['End'] },
      { label: 'mixtape.studio.centerPlayhead', chords: ['Esc'] },
      { label: 'mixtape.studio.workspace.viewShortcut', chords: ['Alt+1', 'Alt+2', 'Alt+3'] },
      { label: 'mixtape.studio.workspace.cycleViewShortcut', chords: ['Alt+[', 'Alt+]'] },
      { label: 'mixtape.studio.workspace.dockTabShortcut', chords: ['Alt+Shift+1..7'] },
      { label: 'mixtape.studio.workspace.collapse', chords: ['Alt+D'] },
      {
        label: 'mixtape.studio.transportQuickToggles',
        chords: ['Alt+L', 'Alt+F', 'Alt+G', 'Alt+M']
      },
      { label: 'mixtape.menuOutput', chords: ['Mod+Shift+E'] },
      { label: 'mixtape.shortcuts.title', chords: ['?'] },
      { label: 'mixtape.studio.beatLines', chords: ['B'] },
      { label: 'mixtape.studio.laneHeight', chords: ['Mod+↑', 'Mod+↓'] },
      { label: 'mixtape.studio.metronome', chords: ['Mod+K'] },
      { label: 'mixtape.studio.recordAutomation', chords: ['F9'] },
      { label: 'mixtape.studio.muteSong', chords: ['M'] },
      { label: 'mixtape.studio.soloTrack', chords: ['S'] },
      { label: 'mixtape.studio.cycleSolo', chords: ['Shift+S'] },
      { label: 'mixtape.studio.bypassHint', chords: ['A'] },
      { label: 'mixtape.shortcuts.zoom', chords: ['＋', '−'], hint: 'mixtape.shortcuts.seekFocus' },
      { label: 'mixtape.shortcuts.fit', chords: ['0'], hint: 'mixtape.shortcuts.seekFocus' },
      { label: 'mixtape.shortcuts.follow', chords: ['F'], hint: 'mixtape.shortcuts.seekFocus' },
      {
        label: 'mixtape.shortcuts.seekBar',
        chords: ['←', '→'],
        hint: 'mixtape.shortcuts.seekFocus'
      },
      { label: 'mixtape.studio.jumpCue', chords: ['Alt+←', 'Alt+→'] },
      { label: 'mixtape.studio.carouselReorderShortcut', chords: ['Alt+←', 'Alt+→'] },
      { label: 'mixtape.studio.jumpPhrase', chords: ['Mod+Shift+←', 'Mod+Shift+→'] },
      { label: 'mixtape.shortcuts.seekEightBars', chords: ['Shift+←', 'Shift+→'] },
      {
        label: 'mixtape.shortcuts.jumpTransition',
        chords: [transportKeys.previous, transportKeys.next],
        hint: 'mixtape.shortcuts.overlapHint'
      },
      { label: 'mixtape.studio.copyTransition', chords: ['Mod+C'] },
      { label: 'mixtape.studio.pasteTransition', chords: ['Mod+V'] },
      { label: 'mixtape.studio.advisor.shortcut', chords: ['1–3', 'Shift+1–3'] },
      {
        label: 'mixtape.studio.advisor.genreBridgeShortcut',
        chords: ['4 / B', 'Shift+4 / Shift+B']
      },
      { label: 'mixtape.studio.zoomToTransitionHint', chords: ['Z'] },
      { label: 'mixtape.studio.mirrorCurve', chords: ['M'] },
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
      {
        label: 'mixtape.shortcuts.nudgeSelection',
        chords: ['←', '→', 'Shift+←', 'Shift+→'],
        hint: 'mixtape.shortcuts.multiSelectHint'
      },
      { label: 'mixtape.studio.markHere', chords: [markerShortcut] },
      {
        label: 'mixtape.studio.jumpMarkerShortcut',
        chords: [`Alt+${markerShortcut}`, `Shift+${markerShortcut}`]
      },
      { label: 'mixtape.studio.insertTime', chords: ['Mod+I'] },
      { label: 'mixtape.studio.loopPoint.start', chords: [transportKeys.start] },
      { label: 'mixtape.studio.loopPoint.end', chords: [transportKeys.end] },
      { label: 'mixtape.studio.loopSeekPoint', chords: ['Alt+Click'] },
      { label: 'mixtape.shortcuts.loopSizeWheel', chords: ['Wheel', 'Shift+Wheel'] },
      { label: 'mixtape.shortcuts.overviewScrub', chords: ['Shift+Drag'] },
      { label: 'mixtape.shortcuts.tracklistExtendSelect', chords: ['Shift+↑', 'Shift+↓'] },
      { label: 'mixtape.shortcuts.laneEqKill', chords: ['1–3', '0'] },
      { label: 'mixtape.studio.rulerLoopGesture', chords: ['Shift+Drag'] },
      { label: 'mixtape.shortcuts.ripple', chords: ['Shift+Drag'] },
      { label: 'mixtape.shortcuts.pan', chords: ['Shift+Wheel'] },
      { label: 'mixtape.shortcuts.cancelLoop', chords: ['Esc'] },
      {
        label: stemMode ? 'mixtape.shortcuts.moveHandoff' : 'mixtape.shortcuts.moveLowHandoff',
        chords: ['←', '→', 'Shift+←', 'Shift+→'],
        hint: stemMode ? 'mixtape.shortcuts.handoffFocus' : 'mixtape.shortcuts.lowHandoffFocus'
      }
    ]
  },
  {
    title: 'mixtape.sampleParam',
    rows: [
      {
        label: 'mixtape.studio.extendRange',
        chords: ['Shift+←', 'Shift+→'],
        hint: 'mixtape.shortcuts.rangeFocus'
      },
      {
        label: 'mixtape.shortcuts.rangeAudition',
        chords: ['Space', 'Wheel'],
        hint: 'mixtape.shortcuts.rangeFocus'
      },
      {
        label: 'mixtape.sampleCopyFull',
        chords: [rangeShortcut],
        hint: 'mixtape.shortcuts.rangeFocus'
      },
      ...stemShortcutKinds.map((kind, index) => ({
        label: 'mixtape.sampleSources.' + kind,
        chords: [stemChord(index)]
      })),
      { label: 'mixtape.studio.dragRange', chords: ['Alt+Drag'] },
      { label: 'mixtape.studio.quickSelectRange', chords: ['Shift+Drag'] },
      { label: 'mixtape.studio.wholeRange', chords: ['Mod+A'] },
      { label: 'mixtape.studio.cutRange', chords: ['Mod+X'] },
      { label: 'mixtape.studio.duplicateRange', chords: ['Mod+D'] },
      { label: 'mixtape.sampleLink.duplicate', chords: ['Mod+D'] },
      { label: 'mixtape.studio.trackSplit', chords: ['Mod+E'] },
      { label: 'mixtape.studio.trackJoin', chords: ['Mod+J'] },
      { label: 'mixtape.studio.splitPlayhead', chords: ['Mod+E'] },
      { label: 'mixtape.studio.joinSample', chords: ['Mod+J'] },
      { label: 'mixtape.sampleLink.key', chords: ['L'] },
      { label: 'mixtape.studio.voiceoverAutoFit', chords: ['A'] },
      { label: 'mixtape.studio.sampleCycleClips', chords: ['[', ']'] },
      { label: 'mixtape.studio.sampleCycleCurve', chords: ['C'] },
      { label: 'mixtape.studio.removeSelectedSamples', chords: ['Delete', 'Backspace'] },
      { label: 'mixtape.shortcuts.copySample', chords: ['Mod+C'] },
      { label: 'mixtape.shortcuts.cutSample', chords: ['Mod+X'] },
      {
        label: 'mixtape.shortcuts.pasteSample',
        chords: ['Mod+V'],
        hint: 'mixtape.shortcuts.seekFocus'
      },
      { label: 'mixtape.shortcuts.vocalFitShortcuts', chords: ['1–9', 'Space', 'S', 'Enter'] }
    ]
  },
  {
    title: 'mixtape.shortcuts.envelope',
    rows: [
      ...Object.entries(trackFxKeys).map(([key, value]) => ({
        label: 'mixtape.studio.transitionEffects.' + value,
        chords: [key.slice(3)],
        hint: 'mixtape.studio.insertTrackBlock'
      })),
      ...Object.entries(trackCurveKeys).map(([key, value]) => ({
        label: 'mixtape.sampleCurve.' + value,
        chords: [key.slice(3)],
        hint: 'mixtape.studio.insertTrackPoint'
      })),
      ...Object.entries(sampleCurveKeys).map(([key, value]) => ({
        label: 'mixtape.sampleCurve.' + value,
        chords: [key === 'KeyL' ? 'Shift+L' : key.slice(3)],
        hint: 'mixtape.studio.insertSamplePoint'
      })),
      { label: 'mixtape.shortcuts.level', chords: ['↑', '↓'] },
      { label: 'mixtape.shortcuts.fineLevel', chords: ['Shift+↑', 'Shift+↓'] },
      { label: 'mixtape.shortcuts.fxPointWheel', chords: ['Wheel', 'Shift+Wheel'] },
      { label: 'mixtape.shortcuts.scratchPreview', chords: ['Space'] },
      { label: 'mixtape.studio.isolateCurveHint', chords: ['1–8'] },
      { label: 'mixtape.envelopeExpand', chords: ['Z'] },
      { label: 'mixtape.studio.nextCurve', chords: ['X'] },
      { label: 'mixtape.studio.cyclePanel', chords: ['Tab', 'Shift+Tab'] },
      { label: 'mixtape.studio.clearCurveRange', chords: ['Mod+Alt+Backspace'] },
      { label: 'mixtape.studio.gridReset', chords: ['Mod+Shift+Backspace'] },
      { label: 'mixtape.studio.clearSong', chords: ['Mod+Backspace'] },
      { label: 'mixtape.shortcuts.resetPoint', chords: ['Home'] },
      { label: 'mixtape.shortcuts.curveShapeMenu', chords: ['Right-Click'] },
      { label: 'mixtape.studio.fxDuplicate', chords: ['Mod+D'] },
      { label: 'mixtape.studio.vstBypass', chords: ['B'] },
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
      { label: 'mixtape.studio.inlineGridModeSingle', chords: ['Drag'] },
      { label: 'mixtape.studio.inlineGridModeFromHere', chords: ['Shift+Drag'] },
      { label: 'mixtape.studio.inlineGridModeWhole', chords: ['Alt+Drag'] },
      { label: 'mixtape.shortcuts.preview', chords: [transportKeys.play] },
      { label: 'mixtape.shortcuts.skipFour', chords: ['←', '→'] },
      { label: 'mixtape.shortcuts.confirmBpm', chords: ['Enter'] }
    ]
  },
  {
    title: 'mixtape.shortcuts.dialogs',
    rows: [
      { label: 'mixtape.shortcuts.previewAudition', chords: ['↑', '↓', 'Space', 'Enter'] },
      { label: 'mixtape.shortcuts.harmonizeProposals', chords: ['[', ']', 'Mod+Enter'] },
      {
        label: 'mixtape.shortcuts.bounceShortcuts',
        chords: ['1–3', 'Space', 'Mod+Enter', 'Mod+E']
      },
      { label: 'mixtape.shortcuts.chapterShortcuts', chords: ['Enter', 'Mod+S'] },
      { label: 'mixtape.shortcuts.peakDecisionShortcuts', chords: ['L', 'K', 'J'] },
      { label: 'mixtape.shortcuts.export', chords: ['Enter', 'E'] },
      { label: 'mixtape.shortcuts.cancelExport', chords: ['Esc'] },
      { label: 'mixtape.shortcuts.closeDialog', chords: ['Esc'] }
    ]
  }
]
