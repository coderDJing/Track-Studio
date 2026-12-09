import type { SongCartOriginKind } from '@shared/songCart'

/**
 * 「出身 × 落放目标」规则表。
 *
 * 总原则：拖出等同于从原位置拖出。只有筛选库 / 精选库之间是移动；其余来源一律不动原处
 * （复制、引用或加入）。规则只在这里定义一次，购物车拖出与普通列表拖拽共用。
 */

export type SongTransferTarget =
  | {
      kind: 'songList'
      uuid: string
      title: string
      libraryName: 'FilterLibrary' | 'CuratedLibrary'
    }
  | { kind: 'setList'; uuid: string; title: string }
  | { kind: 'mixtapeList'; uuid: string; title: string }
  | { kind: 'deck'; deck: 'top' | 'bottom' }
  | { kind: 'player' }
  | { kind: 'recycleBin' }
  | { kind: 'icloud'; directory?: string; rootToken?: string }
  | { kind: 'djPlaylist' }
  | { kind: 'savedFilter' }
  | { kind: 'unsupported'; reasonKey: string }

export type SongTransferAction =
  | 'move'
  | 'copy'
  | 'restore'
  | 'qqImport'
  | 'icloudCopy'
  | 'setReference'
  | 'setCustody'
  | 'setNetease'
  | 'setQq'
  | 'mixtapeReference'
  | 'mixtapeVault'
  | 'mixtapeQq'
  | 'load'
  | 'delete'
  | 'removeEntry'
  | 'icloudExport'
  | 'reorder'

export type SongTransferDecision =
  { ok: true; action: SongTransferAction } | { ok: false; reasonKey: string }

/**
 * 条目与目标列表的关系：
 * - absent：不在目标里
 * - reorder：已在目标窗格里，且窗格当前允许手动排序
 * - presentNoReorder：已在目标窗格里，但窗格按其它列排序或有筛选
 * - presentInTree：已在目标歌单里，落点是左侧歌单树（没有落点位置可言）
 */
export type SongTransferPresence = 'absent' | 'reorder' | 'presentNoReorder' | 'presentInTree'

export type SongTransferSubject = {
  originKind: SongCartOriginKind
  unavailableReasonKey?: string
}

const blocked = (reasonKey: string): SongTransferDecision => ({ ok: false, reasonKey })
const allow = (action: SongTransferAction): SongTransferDecision => ({ ok: true, action })

const resolveSongListAction = (kind: SongCartOriginKind): SongTransferDecision => {
  switch (kind) {
    case 'library':
    case 'external':
      return allow('move')
    case 'recycle':
      return allow('restore')
    case 'neteaseOnline':
      return blocked('songCart.reason.needsDownload')
    case 'qq':
      return allow('qqImport')
    case 'icloud':
      return allow('icloudCopy')
    default:
      return allow('copy')
  }
}

const resolveSetAction = (kind: SongCartOriginKind): SongTransferDecision => {
  switch (kind) {
    case 'recycle':
      return blocked('songCart.reason.restoreFirst')
    case 'icloud':
      return blocked('songCart.reason.downloadToLibraryFirst')
    case 'library':
    case 'set':
      return allow('setReference')
    case 'neteaseOnline':
    case 'neteaseDownloaded':
      return allow('setNetease')
    case 'qq':
      return allow('setQq')
    default:
      return allow('setCustody')
  }
}

const resolveMixtapeAction = (kind: SongCartOriginKind): SongTransferDecision => {
  switch (kind) {
    case 'recycle':
      return blocked('songCart.reason.restoreFirst')
    case 'icloud':
      return blocked('songCart.reason.downloadToLibraryFirst')
    case 'neteaseOnline':
      return blocked('songCart.reason.needsDownload')
    case 'qq':
      return allow('mixtapeQq')
    case 'library':
    case 'set':
    case 'mixtape':
    case 'recording':
      return allow('mixtapeReference')
    default:
      return allow('mixtapeVault')
  }
}

const resolveRecycleBinAction = (kind: SongCartOriginKind): SongTransferDecision => {
  switch (kind) {
    case 'library':
    case 'recording':
      return allow('delete')
    case 'set':
    case 'mixtape':
    case 'external':
      return allow('removeEntry')
    case 'recycle':
      return blocked('songCart.reason.alreadyInRecycleBin')
    default:
      return blocked('songCart.reason.cannotDeleteSource')
  }
}

const isListTarget = (target: SongTransferTarget) =>
  target.kind === 'songList' || target.kind === 'setList' || target.kind === 'mixtapeList'

export const resolveSongTransfer = (
  subject: SongTransferSubject,
  target: SongTransferTarget,
  presence: SongTransferPresence = 'absent'
): SongTransferDecision => {
  if (subject.unavailableReasonKey) return blocked(subject.unavailableReasonKey)
  if (target.kind === 'unsupported') return blocked(target.reasonKey)
  if (target.kind === 'savedFilter') return blocked('songCart.reason.savedFilter')
  if (target.kind === 'djPlaylist') return blocked('songCart.reason.djPlaylist')
  if (isListTarget(target)) {
    if (presence === 'reorder') return allow('reorder')
    if (presence === 'presentNoReorder') return blocked('songCart.reason.reorderNeedsIndexSort')
    if (presence === 'presentInTree') return blocked('songCart.reason.alreadyInList')
  }
  switch (target.kind) {
    case 'songList':
      return resolveSongListAction(subject.originKind)
    case 'setList':
      return resolveSetAction(subject.originKind)
    case 'mixtapeList':
      return resolveMixtapeAction(subject.originKind)
    case 'deck':
    case 'player':
      return subject.originKind === 'icloud'
        ? blocked('songCart.reason.downloadToLibraryFirst')
        : allow('load')
    case 'recycleBin':
      return resolveRecycleBinAction(subject.originKind)
    case 'icloud':
      return subject.originKind === 'library'
        ? allow('icloudExport')
        : blocked('songCart.reason.icloudExportLibraryOnly')
  }
}

/** 动作对应的提示文案键（拖动时跟手显示）。 */
export const songTransferActionLabelKey = (action: SongTransferAction): string => {
  switch (action) {
    case 'move':
      return 'songCart.action.move'
    case 'copy':
      return 'songCart.action.copy'
    case 'restore':
      return 'songCart.action.restore'
    case 'qqImport':
    case 'icloudCopy':
      return 'songCart.action.import'
    case 'setReference':
    case 'setCustody':
    case 'setNetease':
    case 'setQq':
      return 'songCart.action.addToSet'
    case 'mixtapeReference':
    case 'mixtapeVault':
    case 'mixtapeQq':
      return 'songCart.action.addToMixtape'
    case 'load':
      return 'songCart.action.load'
    case 'delete':
      return 'songCart.action.delete'
    case 'removeEntry':
      return 'songCart.action.removeEntry'
    case 'icloudExport':
      return 'songCart.action.icloudExport'
    case 'reorder':
      return 'songCart.action.reorder'
  }
}
