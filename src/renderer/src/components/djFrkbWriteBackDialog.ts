import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import {
  createDefaultDjFrkbCommentTagConfig,
  normalizeDjFrkbCommentTagConfig,
  type CommentTagSourceSong,
  type DjFrkbCommentTagConfigMap
} from '@shared/djFrkbCommentTags'
import DjFrkbWriteBackDialog, {
  type DjFrkbWriteBackCounts,
  type DjFrkbWriteBackSelection,
  type DjFrkbWriteBackTargetLibrary
} from './djFrkbWriteBackDialog.vue'

export type {
  DjFrkbWriteBackCounts,
  DjFrkbWriteBackSelection,
  DjFrkbWriteBackTargetLibrary,
  DjFrkbCommentTagConfigMap
}

const STORAGE_KEY = 'frkb:dj-write-back-selection:v2'

export const loadSavedDjFrkbWriteBackSelection = (): DjFrkbWriteBackSelection => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return {
        grid: true,
        key: true,
        energyComment: true,
        commentTags: createDefaultDjFrkbCommentTagConfig()
      }
    }
    const parsed = JSON.parse(raw) as Partial<DjFrkbWriteBackSelection>
    return {
      grid: parsed.grid !== false,
      key: parsed.key !== false,
      energyComment: parsed.energyComment !== false,
      commentTags: normalizeDjFrkbCommentTagConfig(parsed.commentTags)
    }
  } catch {
    return {
      grid: true,
      key: true,
      energyComment: true,
      commentTags: createDefaultDjFrkbCommentTagConfig()
    }
  }
}

export const saveDjFrkbWriteBackSelection = (selection: DjFrkbWriteBackSelection) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(selection))
  } catch {}
}

export default (options: {
  totalCount: number
  targetLibrary: DjFrkbWriteBackTargetLibrary
  counts: DjFrkbWriteBackCounts
  commentSongs: CommentTagSourceSong[]
}) =>
  new Promise<DjFrkbWriteBackSelection | null>((resolve) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const initialSelection = loadSavedDjFrkbWriteBackSelection()

    const close = (value: DjFrkbWriteBackSelection | null) => {
      render(null, container)
      container.remove()
      resolve(value)
    }

    const vnode = createVNode(DjFrkbWriteBackDialog, {
      ...options,
      initialSelection,
      confirmCallback: (
        value: DjFrkbWriteBackSelection,
        meta?: { persistEnergyComment: boolean; rawEnergyComment: boolean }
      ) => {
        saveDjFrkbWriteBackSelection({
          grid: options.counts.grid > 0 ? value.grid : initialSelection.grid,
          key: options.counts.key > 0 ? value.key : initialSelection.key,
          energyComment: meta?.persistEnergyComment
            ? meta.rawEnergyComment
            : initialSelection.energyComment,
          commentTags: value.commentTags
        })
        close(value)
      },
      cancelCallback: () => close(null)
    })
    attachAppContext(vnode)
    render(vnode, container)
  })
