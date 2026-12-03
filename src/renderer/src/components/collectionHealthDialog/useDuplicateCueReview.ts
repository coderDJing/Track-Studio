import { ref, shallowRef, watch, type Ref } from 'vue'
import type {
  CollectionHealthActionResponse,
  CollectionHealthDuplicateGroup,
  CollectionHealthSnapshot
} from '@shared/collectionHealth'
import {
  cuePreviewBlocked,
  planDuplicateCues,
  type CueChoices,
  type CuePreview
} from '@shared/duplicateCueMerge'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'

type Job = { group: CollectionHealthDuplicateGroup; keepFilePath: string }
export type DuplicateReview = {
  batch: boolean
  groups: CuePreview[]
  unavailable: string[]
  requestId: number
}
export const readyForBatch = (g: CuePreview) =>
  !cuePreviewBlocked(g) && !planDuplicateCues(g.members).unresolved

export function useDuplicateCueReview(
  requestId: Readonly<Ref<number>>,
  busy: Ref<boolean>,
  setSnapshot: (s: CollectionHealthSnapshot | null) => void
) {
  const review = shallowRef<DuplicateReview | null>(null)
  const progress = ref('')
  const heldGroups = ref<string[]>([])
  watch(requestId, () => {
    review.value = null
    heldGroups.value = []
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
    if (busy.value || !requestId.value) return
    const id = requestId.value
    const groups: CuePreview[] = []
    const unavailable: string[] = []
    busy.value = true
    try {
      for (const [i, job] of jobs.entries()) {
        if (requestId.value !== id) return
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
      if (requestId.value !== id) return
      if (!batch && !groups.length) await showFailures(unavailable)
      else review.value = { groups, batch, unavailable, requestId: id }
    } finally {
      busy.value = false
      progress.value = ''
    }
  }

  async function apply(choices: CueChoices, discard: boolean) {
    const pending = review.value
    if (!pending || busy.value || requestId.value !== pending.requestId) return
    busy.value = true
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
        if (requestId.value !== pending.requestId) return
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
      if (requestId.value !== pending.requestId) return
      if (pending.batch) heldGroups.value = [...held]
      review.value = null
      if (failed.length) await showFailures(failed)
    } finally {
      busy.value = false
      progress.value = ''
    }
  }
  return {
    review,
    heldGroups,
    progress,
    apply,
    cancel: () => {
      if (!busy.value) review.value = null
    },
    removeDuplicates: (group: CollectionHealthDuplicateGroup, keepFilePath: string) =>
      open([{ group, keepFilePath }], false),
    mergeSureDuplicates: (jobs: Job[]) => open(jobs, true)
  }
}
