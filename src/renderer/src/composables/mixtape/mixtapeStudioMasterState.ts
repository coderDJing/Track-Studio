import { shallowRef } from 'vue'
import {
  neutralChannel,
  studioLoudnessGain,
  type MixtapeStudioMaster
} from '@shared/mixtapeStudioMaster'
import type { TransportEntry } from './timelineTransportAudioData'

export const studioMaster = shallowRef<MixtapeStudioMaster>()
let settingRequest: Promise<MixtapeStudioMaster> | undefined
let writingSettings: Promise<MixtapeStudioMaster> | undefined

function playlistId() {
  return new URLSearchParams(window.location.search).get('playlistId') ?? ''
}

export async function readStudioMaster() {
  if (!playlistId()) return undefined
  if (writingSettings) return writingSettings
  if (studioMaster.value) return studioMaster.value
  settingRequest ??= (async () => {
    try {
      const settings: MixtapeStudioMaster = await window.electron.ipcRenderer.invoke(
        'mixtape:studio-master',
        { playlistId: playlistId() }
      )
      studioMaster.value = settings
      return settings
    } finally {
      settingRequest = undefined
    }
  })()
  return settingRequest
}

export async function updateStudioMaster(
  change: Partial<MixtapeStudioMaster> & { beforeVst?: MixtapeStudioMaster['vst'] }
) {
  const writing: Promise<MixtapeStudioMaster> = window.electron.ipcRenderer.invoke(
    'mixtape:studio-master',
    { playlistId: playlistId(), change }
  )
  writingSettings = writing
  try {
    studioMaster.value = await writing
  } finally {
    if (writingSettings === writing) writingSettings = undefined
  }
}

export async function prepareStudioLoudness(
  entries: TransportEntry[],
  settings: MixtapeStudioMaster | undefined
) {
  if (!settings) return
  const songs = entries.filter((entry) => !entry.sampleClip)
  for (const entry of songs)
    entry.channelControls = settings.tracks?.[entry.trackId] ?? neutralChannel
  if (!settings.autoGain) return
  const filePaths = [...new Set(songs.map((entry) => entry.filePath))]
  if (!filePaths.length) return
  const measurements: { filePath: string; lufs: number | null }[] =
    await window.electron.ipcRenderer.invoke('mixtape:studio-loudness', {
      playlistId: playlistId(),
      filePaths
    })
  const byPath = new Map(
    measurements.map(({ filePath, lufs }) => [
      filePath,
      studioLoudnessGain(lufs, settings.targetLufs)
    ])
  )
  for (const entry of songs) {
    const gain = byPath.get(entry.filePath)
    if (gain === undefined) throw new Error('MIXTAPE_LOUDNESS_RESULT_MISSING')
    entry.studioGain = gain
  }
}
