import rightClickMenu from '../../components/rightClickMenu'
import type { IMenu } from 'src/types/globals'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { StudioTransitionPreset } from './clubCraftTransitionPresets'
import { hasStudioStemAssets } from './mixtapeStudioStem'
import { computeTransitionBpmGapRatio } from './studioTransitionAdvisor'

type TransitionContextMenuOptions = {
  row: TransitionDirectoryRow
  event: MouseEvent
  locked: boolean
  busy: boolean
  isValid: () => boolean
  onEdit: (row: TransitionDirectoryRow) => void
  onAudition: (row: TransitionDirectoryRow) => void
  onZoom?: (row: TransitionDirectoryRow) => void
  onCurves: (row: TransitionDirectoryRow) => void
  onStems: (row: TransitionDirectoryRow) => void
  onEffects: (row: TransitionDirectoryRow) => void
  onPreset: (row: TransitionDirectoryRow, preset: StudioTransitionPreset) => void
  onGenreBridge?: (row: TransitionDirectoryRow, spinback: boolean) => void
  onCopy?: (row: TransitionDirectoryRow) => void
  onPaste?: (row: TransitionDirectoryRow) => void
  canPaste?: boolean
  onToggleLock: (row: TransitionDirectoryRow) => void
}

export async function openStudioTransitionContextMenu({
  row,
  event,
  locked,
  busy,
  isValid,
  onEdit,
  onAudition,
  onZoom,
  onCurves,
  onStems,
  onEffects,
  onPreset,
  onGenreBridge,
  onCopy,
  onPaste,
  canPaste,
  onToggleLock
}: TransitionContextMenuOptions) {
  const isPair = row.items.length === 2
  const menuArr: IMenu[][] = [
    [
      { menuName: 'mixtape.studio.editTransition' },
      { menuName: 'mixtape.audition.menu' },
      ...(onZoom ? [{ menuName: 'mixtape.studio.zoomToTransition' as const }] : [])
    ]
  ]
  if (isPair) {
    menuArr.push([
      { menuName: 'mixtape.studio.curveTone' },
      { menuName: 'mixtape.studio.curveStems' },
      { menuName: 'mixtape.studio.curveEffects' }
    ])
    if (!locked && !busy) {
      const hasStems = row.items.every(({ track }) => hasStudioStemAssets(track))
      const stemItems: IMenu[] = hasStems
        ? [{ menuName: 'mixtape.audition.stemBlend' }, { menuName: 'mixtape.audition.stemSwap' }]
        : []
      menuArr.push([
        { menuName: 'mixtape.audition.crossfade' },
        { menuName: 'mixtape.audition.bassSwap' },
        ...stemItems
      ])
      if (onGenreBridge && computeTransitionBpmGapRatio(row.bpms) >= 0.1) {
        menuArr.push([
          { menuName: 'mixtape.studio.advisor.genreBridgeMenu' },
          { menuName: 'mixtape.studio.advisor.genreBridgeSpinbackMenu' }
        ])
      }
    }
    if (!busy && (onCopy || (onPaste && canPaste && !locked))) {
      menuArr.push([
        ...(onCopy ? [{ menuName: 'mixtape.studio.copyTransition' as const }] : []),
        ...(onPaste && canPaste && !locked
          ? [{ menuName: 'mixtape.studio.pasteTransition' as const }]
          : [])
      ])
    }
    if (!busy) {
      menuArr.push([{ menuName: locked ? 'mixtape.pairLocked' : 'mixtape.lockPairShort' }])
    }
  }
  const result = await rightClickMenu({
    menuArr,
    clickEvent: event,
    isValid
  })
  if (result === 'cancel') return
  const action = result.menuName
  if (action === 'mixtape.studio.editTransition') {
    onEdit(row)
  } else if (action === 'mixtape.audition.menu') {
    onAudition(row)
  } else if (action === 'mixtape.studio.zoomToTransition') {
    onZoom?.(row)
  } else if (action === 'mixtape.studio.curveTone') {
    onCurves(row)
  } else if (action === 'mixtape.studio.curveStems') {
    onStems(row)
  } else if (action === 'mixtape.studio.curveEffects') {
    onEffects(row)
  } else if (action === 'mixtape.studio.copyTransition') {
    onCopy?.(row)
  } else if (action === 'mixtape.studio.pasteTransition') {
    onPaste?.(row)
  } else if (action === 'mixtape.pairLocked' || action === 'mixtape.lockPairShort') {
    onToggleLock(row)
  } else if (action === 'mixtape.studio.advisor.genreBridgeMenu') {
    onGenreBridge?.(row, false)
  } else if (action === 'mixtape.studio.advisor.genreBridgeSpinbackMenu') {
    onGenreBridge?.(row, true)
  } else if (action.startsWith('mixtape.audition.')) {
    const preset = action.slice('mixtape.audition.'.length) as StudioTransitionPreset
    onPreset(row, preset)
  }
}
