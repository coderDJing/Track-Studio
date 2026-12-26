import { nextTick, onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import type {
  CollectionHealthActionResponse,
  CollectionHealthDuplicateGroup,
  CollectionHealthSnapshot
} from '@shared/collectionHealth'
import {
  cuePreviewBlocked,
  hasCueShifts,
  planDuplicateCues,
  type CueChoices,
  type CuePreview
} from '@shared/duplicateCueMerge'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'

type Job = { group: CollectionHealthDuplicateGroup; keepFilePath: string }
export type DuplicateReview = {
  batch: boolean
  groups: CuePreview[]
  unavailable: string[]
  requestId: number
}
export const readyForBatch = (g: CuePreview) =>
  !cuePreviewBlocked(g) && !hasCueShifts(g) && !planDuplicateCues(g.members).unresolved

export function useDuplicateCueReview(
  requestId: Readonly<Ref<number>>,
  busy: Ref<boolean>,
  setSnapshot: (s: CollectionHealthSnapshot | null) => void,
  onRemoved?: (response: CollectionHealthActionResponse) => void
) {
  const runtime = useRuntimeStore()
  const review = shallowRef<DuplicateReview | null>(null)
  const progress = ref('')
  const heldGroups = ref<string[]>([])
  let disposed = false
  let opener: HTMLElement | null = null

  onUnmounted(() => {
    disposed = true
    opener = null
  })

  const captureOpener = () => {
    if (typeof document === 'undefined' || typeof HTMLElement === 'undefined') return null
    return document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  const restoreOpenerFocus = async (target: HTMLElement | null) => {
    if (disposed || !target || typeof document === 'undefined') return
    await nextTick()
    if (
      !disposed &&
      document.activeElement === document.body &&
      target.isConnected &&
      !target.matches(':disabled')
    ) {
      target.focus({ preventScroll: true })
    }
  }

  watch(requestId, () => {
    review.value = null
    heldGroups.value = []
    opener = null
  })
  const showFailures = (paths: string[]) =>
    confirm({
      title: t('collectionHealth.cues.failed'),
      content: paths,
      confirmShow: false,
      textAlign: 'left',
      canCopyText: true
    })
  async function open(jobs: Job[], batch: boolean) {
    if (disposed || busy.value || !requestId.value) return
    const id = requestId.value
    const nextOpener = captureOpener()
    const groups: CuePreview[] = []
    const unavailable: string[] = []
    let failurePaths: string[] | null = null
    busy.value = true
    try {
      for (const [i, job] of jobs.entries()) {
        if (disposed || requestId.value !== id) return
        progress.value = t('collectionHealth.cues.checking', { now: i + 1, total: jobs.length })
        try {
          const item: CuePreview | null = await window.electron.ipcRenderer.invoke(
            'collection-health:preview-duplicate-cues',
            {
              requestId: id,
              groupId: job.group.groupId,
              keepFilePath: job.keepFilePath
            }
          )
          if (!item) throw Error('expired-preview')
          groups.push(item)
        } catch {
          unavailable.push(job.keepFilePath)
        }
      }
      if (disposed || requestId.value !== id) return
      if (!batch && !groups.length) {
        failurePaths = unavailable
      } else {
        opener = nextOpener
        if (batch) {
          heldGroups.value = [
            ...unavailable,
            ...groups.filter((g) => !readyForBatch(g)).map((g) => g.members[0].filePath)
          ]
        }
        review.value = { groups, batch, unavailable, requestId: id }
      }
    } finally {
      busy.value = false
      progress.value = ''
    }
    if (failurePaths && !disposed && requestId.value === id) {
      await showFailures(failurePaths)
      await restoreOpenerFocus(nextOpener)
    }
  }

  async function apply(choices: CueChoices, discard: boolean) {
    const pending = review.value
    if (disposed || !pending || busy.value || requestId.value !== pending.requestId) return
    if (runtime.isProgressing) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }
    const returnFocusTarget = opener
    busy.value = true
    runtime.isProgressing = true
    const failed: string[] = []
    const held = new Set(pending.unavailable)
    try {
      const jobs = pending.batch ? pending.groups.filter(readyForBatch) : pending.groups
      if (pending.batch) {
        for (const group of pending.groups) {
          if (!readyForBatch(group)) held.add(group.members[0].filePath)
        }
      }
      for (const [i, job] of jobs.entries()) {
        if (disposed || requestId.value !== pending.requestId) return
        progress.value = t('collectionHealth.cues.applying', { now: i + 1, total: jobs.length })
        const keepFilePath = job.members[0].filePath
        try {
          const result: CollectionHealthActionResponse | null =
            await window.electron.ipcRenderer.invoke('collection-health:remove-duplicates', {
              requestId: pending.requestId,
              groupId: job.groupId,
              keepFilePath,
              token: job.token,
              choices: { ...choices },
              discard
            })
          if (!result) throw Error('expired-preview')
          setSnapshot(result.snapshot)
          onRemoved?.(result)
          if (result.failed.length) {
            held.add(keepFilePath)
            for (const { filePath, error } of result.failed) {
              const reason = [
                'duplicate-file-changed',
                'stale-cue-preview',
                'expired-scan'
              ].includes(error)
                ? t('collectionHealth.cues.sourceChanged')
                : error
              failed.push(t('collectionHealth.cues.failureDetail', { filePath, reason }))
            }
          }
        } catch {
          held.add(keepFilePath)
          failed.push(keepFilePath)
        }
      }
      if (disposed || requestId.value !== pending.requestId) return
      if (pending.batch) heldGroups.value = [...held]
      review.value = null
      opener = null
    } finally {
      runtime.isProgressing = false
      busy.value = false
      progress.value = ''
    }
    if (!disposed && requestId.value === pending.requestId) {
      if (failed.length) await showFailures(failed)
      await restoreOpenerFocus(returnFocusTarget)
    }
  }
  return {
    review,
    heldGroups,
    progress,
    apply,
    cancel: () => {
      if (busy.value) return
      const returnFocusTarget = opener
      opener = null
      review.value = null
      void restoreOpenerFocus(returnFocusTarget)
    },
    removeDuplicates: (group: CollectionHealthDuplicateGroup, keepFilePath: string) =>
      open([{ group, keepFilePath }], false),
    mergeSureDuplicates: (jobs: Job[]) => open(jobs, true)
  }
}
