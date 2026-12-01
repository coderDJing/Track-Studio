import { ref, shallowRef, type Ref } from 'vue'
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
    try {
      const jobs = pending.batch ? pending.groups.filter(readyForBatch) : pending.groups
      for (const [i, job] of jobs.entries()) {
        progress.value = t('collectionHealth.cues.applying', { now: i + 1, total: jobs.length })
        try {
          const result: CollectionHealthActionResponse | null =
            await window.electron.ipcRenderer.invoke('collection-health:remove-duplicates', {
              requestId: pending.requestId,
              groupId: job.groupId,
              keepFilePath: job.members[0].filePath,
              token: job.token,
              choices: { ...choices },
              discard
            })
          if (!result) throw Error('expired-preview')
          setSnapshot(result.snapshot)
          failed.push(...result.failed.map((f) => f.filePath))
        } catch {
          failed.push(job.members[0].filePath)
        }
      }
      heldGroups.value = pending.batch
        ? [
            ...pending.unavailable,
            ...pending.groups.filter((g) => !readyForBatch(g)).map((g) => g.members[0].filePath),
            ...failed
          ]
        : []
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
