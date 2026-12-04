import type { MixtapeSampleClip, SampleKind } from '@shared/mixtapeSampleClips'
import { buildMixCueSheet } from '@shared/mixtapeCueSheet'
import { rememberExportPreferences, type MixtapeExportSettings } from './mixtapeExportPreferences'
import { exportMaster } from './mixtapeExportMaster'
import { streamCommand, type StreamMix } from './mixtapeStreamRender'
import { nextTick, shallowRef } from 'vue'
import type ConfirmDialog from '@renderer/components/confirmDialog'
import type { MixtapeStemProfile, MixtapeTrack } from '@renderer/composables/mixtape/types'
import type { MixtapeOutputProgressPayload } from '@renderer/composables/mixtape/timelineTransportRenderWav'
import type { MixtapeOutputProgressState } from '@renderer/composables/mixtape/mixtapeOutputProgress'

type ValueRef<T> = {
  value: T
}

type MixtapeOutputUiContext = {
  tracks: ValueRef<MixtapeTrack[]>
  chapters: () => import('@shared/mixtapeChapterText').MixtapeChapterTrackInput[]
  hasSamples: () => boolean
  mixtapeStemProfile: ValueRef<MixtapeStemProfile>
  outputDialogVisible: ValueRef<boolean>
  outputRunning: ValueRef<boolean>
  outputPath: ValueRef<string>
  outputFormat: ValueRef<'wav' | 'mp3'>
  outputFilename: ValueRef<string>
  outputProgressKey: ValueRef<string>
  outputProgressPercent: ValueRef<number>
  outputProgressDone: ValueRef<number>
  outputProgressTotal: ValueRef<number>
  stream: StreamMix
  seekPeak: (sec: number) => void
  resolveMixtapeOutputProgressState: (
    current: MixtapeOutputProgressState,
    nextPayload?: MixtapeOutputProgressPayload | null
  ) => MixtapeOutputProgressState
  confirmDialog: typeof ConfirmDialog
  t: (key: string, payload?: Record<string, unknown>) => string
}

export const createMixtapeOutputUi = (ctx: MixtapeOutputUiContext) => {
  const {
    tracks,
    mixtapeStemProfile,
    outputDialogVisible,
    outputRunning,
    outputPath,
    outputFormat,
    outputFilename,
    outputProgressKey,
    outputProgressPercent,
    outputProgressDone,
    outputProgressTotal,
    resolveMixtapeOutputProgressState,
    confirmDialog,
    t
  } = ctx
  let currentOutputRequestId = ''
  let outputCancelRequested = false

  const createOutputRequestId = () =>
    `mixtape_output_${Date.now()}_${Math.random().toString(16).slice(2)}`

  const sampleOutput = shallowRef<{
    id: string
    filename: string
    selection: boolean
    clip?: MixtapeSampleClip
  } | null>(null)
  const openSampleOutputDialog = (
    id: string,
    filename: string,
    clip?: MixtapeSampleClip,
    selection = !!clip
  ) => {
    if (outputRunning.value || outputDialogVisible.value) return
    sampleOutput.value = { id, filename, clip, selection }
    outputDialogVisible.value = true
  }
  const openOutputDialog = () => {
    if (outputRunning.value) return
    sampleOutput.value = null
    outputDialogVisible.value = true
  }

  const applyOutputProgressPayload = (payload: MixtapeOutputProgressPayload | null) => {
    const nextState = resolveMixtapeOutputProgressState(
      {
        stageKey: outputProgressKey.value,
        done: outputProgressDone.value,
        total: outputProgressTotal.value,
        percent: outputProgressPercent.value
      },
      payload
    )
    outputProgressKey.value = nextState.stageKey
    outputProgressDone.value = nextState.done
    outputProgressTotal.value = nextState.total
    outputProgressPercent.value = nextState.percent
  }

  const runMixtapeOutput = async (
    destination: MixtapeExportSettings & {
      outputPath: string
      outputFilename: string
    },
    sampleId?: string,
    selectionClip?: MixtapeSampleClip
  ) => {
    if (outputRunning.value) return
    const normalizedOutputPath = destination.outputPath.trim()
    const normalizedFilename = destination.outputFilename.trim()
    if (!normalizedOutputPath) {
      await confirmDialog({
        title: t('common.error'),
        content: [t('mixtape.outputPathRequired')],
        confirmShow: false
      })
      return
    }
    if (!normalizedFilename) {
      await confirmDialog({
        title: t('common.error'),
        content: [t('mixtape.outputFilenameRequired')],
        confirmShow: false
      })
      return
    }
    if (!tracks.value.length && !ctx.hasSamples()) {
      await confirmDialog({
        title: t('common.error'),
        content: [t('mixtape.outputNoTracks')],
        confirmShow: false
      })
      return
    }
    const chapters =
      !sampleId && destination.cueSheet && destination.outputFormat === 'wav'
        ? ctx.chapters()
        : undefined
    if (chapters) {
      try {
        if (!buildMixCueSheet(normalizedFilename, chapters)) throw Error('mixtape.cueNoTracks')
      } catch (error) {
        await confirmDialog({
          title: t('common.warning'),
          content: [t(error instanceof Error ? error.message : 'common.error')],
          confirmShow: false
        })
        return
      }
    }
    outputRunning.value = true
    outputCancelRequested = false
    currentOutputRequestId = createOutputRequestId()
    outputProgressKey.value = 'mixtape.outputProgressPreparing'
    outputProgressDone.value = 0
    outputProgressTotal.value = 100
    outputProgressPercent.value = 0
    await nextTick()

    const outputRequest = {
      requestId: currentOutputRequestId,
      outputPath: normalizedOutputPath,
      outputFormat: sampleId ? ('wav' as const) : destination.outputFormat,
      outputFilename: normalizedFilename
    }

    try {
      const result = await exportMaster(
        ctx.stream,
        ctx.seekPeak,
        {
          id: currentOutputRequestId,
          sample: sampleId ? { id: sampleId, clip: selectionClip } : undefined,
          stemProfile: mixtapeStemProfile.value,
          tailSec: sampleId ? undefined : destination.tailSec,
          destination: {
            ...outputRequest,
            bitDepth: destination.bitDepth,
            ...(chapters && { chapters })
          },
          onProgress: applyOutputProgressPayload,
          shouldAbort: () => outputCancelRequested
        },
        !sampleId && !!destination.limiter
      )
      if (result === null) return
      if (!sampleId) outputFormat.value = destination.outputFormat
      rememberExportPreferences(!!sampleId, destination)
      applyOutputProgressPayload({
        stageKey: 'mixtape.outputProgressFinished',
        done: 100,
        total: 100,
        percent: 100
      })
      outputRunning.value = false
      await confirmDialog({
        title: t('common.finished'),
        content: [t('mixtape.outputFinishedHint', { path: String(result?.outputPath || '') })],
        confirmShow: false,
        textAlign: 'left',
        innerWidth: 500
      })
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error || t('common.error'))
      const isCancelled = rawMessage === 'mixtape.outputCancelled'
      const isTimeout = rawMessage === 'mixtape.outputTimeout'
      const message = t(rawMessage)
      applyOutputProgressPayload({
        stageKey: isCancelled ? 'mixtape.outputProgressCancelled' : 'mixtape.outputProgressFailed',
        done: 100,
        total: 100,
        percent: 100
      })
      outputRunning.value = false
      await confirmDialog({
        title: isCancelled ? t('common.cancel') : t('common.error'),
        content: [
          isCancelled
            ? t('mixtape.outputCancelledHint')
            : isTimeout
              ? t('mixtape.outputFailedHint', { reason: t('mixtape.outputTimeout') })
              : t('mixtape.outputFailedHint', { reason: message })
        ],
        confirmShow: false,
        textAlign: 'left',
        innerWidth: 500
      })
    } finally {
      outputRunning.value = false
      outputCancelRequested = false
      currentOutputRequestId = ''
    }
  }

  const handleOutputCancelRunning = async () => {
    if (!outputRunning.value) return
    outputCancelRequested = true
    outputProgressKey.value = 'mixtape.outputProgressCancelling'
    const requestId = currentOutputRequestId
    if (!requestId) return
    try {
      await streamCommand(requestId, 'cancel')
    } catch (error) {
      console.error('[mixtape] cancel output failed', error)
    }
  }

  const handleOutputDialogConfirm = async (
    payloadValue: MixtapeExportSettings & {
      selectionKind?: SampleKind
      outputPath: string
      outputFilename: string
    }
  ) => {
    const sample = sampleOutput.value
    if (!sample) {
      outputPath.value = payloadValue.outputPath
      outputFilename.value = payloadValue.outputFilename
    }
    outputDialogVisible.value = false
    try {
      const clip = sample?.clip && {
        ...sample.clip,
        kind: payloadValue.selectionKind ?? sample.clip.kind
      }
      await runMixtapeOutput(payloadValue, sample?.id, clip)
    } finally {
      if (sampleOutput.value === sample) sampleOutput.value = null
    }
  }

  const handleOutputDialogCancel = () => {
    sampleOutput.value = null
    outputDialogVisible.value = false
  }

  return {
    openOutputDialog,
    openSampleOutputDialog,
    sampleOutput,
    applyOutputProgressPayload,
    handleOutputDialogConfirm,
    handleOutputDialogCancel,
    handleOutputCancelRunning
  }
}
