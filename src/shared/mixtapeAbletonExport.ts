export type AbletonExportTrackClip = {
  id: string
  title: string
  filePath: string
  laneIndex: number
  startSec: number
  durationSec: number
  sourceStartSec?: number
  sourceDurationSec: number
  bpm: number
  pitchSemitones?: number
  fadeInSec?: number
  fadeOutSec?: number
}

export type AbletonExportSampleClip = {
  id: string
  title: string
  filePath: string
  laneIndex: number
  startSec: number
  durationSec: number
  sourceStartSec: number
  gainDb?: number
  fadeInSec?: number
  fadeOutSec?: number
}

export type AbletonExportProjectInput = {
  projectName: string
  masterBpm: number
  tracks: AbletonExportTrackClip[]
  sampleClips?: AbletonExportSampleClip[]
}

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function normalizeAbletonPath(filePath: string): string {
  return String(filePath || '').replace(/\\/g, '/')
}

function formatNum(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return Number(value.toFixed(6)).toString()
}

function renderAudioClipXml(params: {
  clipId: number
  title: string
  filePath: string
  startBeat: number
  endBeat: number
  loopStartBeat: number
  loopEndBeat: number
  sourceStartSec: number
  sourceEndSec: number
  pitchSemitones: number
  fadeInBeats: number
  fadeOutBeats: number
}): string {
  const {
    clipId,
    title,
    filePath,
    startBeat,
    endBeat,
    loopStartBeat,
    loopEndBeat,
    sourceStartSec,
    sourceEndSec,
    pitchSemitones,
    fadeInBeats,
    fadeOutBeats
  } = params
  const normPath = escapeXml(normalizeAbletonPath(filePath))
  const safeTitle = escapeXml(title)
  const hasFades = fadeInBeats > 0.001 || fadeOutBeats > 0.001
  return [
    `            <AudioClip Id="${clipId}" Time="${formatNum(startBeat)}">`,
    `              <CurrentStart Value="${formatNum(startBeat)}" />`,
    `              <CurrentEnd Value="${formatNum(endBeat)}" />`,
    `              <Loop>`,
    `                <LoopStart Value="${formatNum(loopStartBeat)}" />`,
    `                <LoopEnd Value="${formatNum(loopEndBeat)}" />`,
    `                <StartRelative Value="0" />`,
    `                <LoopOn Value="false" />`,
    `              </Loop>`,
    `              <Name Value="${safeTitle}" />`,
    `              <PitchCoarse Value="${Math.round(pitchSemitones)}" />`,
    `              <PitchFine Value="0" />`,
    `              <IsWarped Value="true" />`,
    `              <WarpMarkers>`,
    `                <WarpMarker Id="0" SecTime="${formatNum(sourceStartSec)}" BeatTime="${formatNum(loopStartBeat)}" />`,
    `                <WarpMarker Id="1" SecTime="${formatNum(sourceEndSec)}" BeatTime="${formatNum(loopEndBeat)}" />`,
    `              </WarpMarkers>`,
    `              <Fades>`,
    `                <FadeInLength Value="${formatNum(Math.max(0, fadeInBeats))}" />`,
    `                <FadeOutLength Value="${formatNum(Math.max(0, fadeOutBeats))}" />`,
    `                <ClipFadesAreEnabled Value="${hasFades ? 'true' : 'false'}" />`,
    `              </Fades>`,
    `              <SampleRef>`,
    `                <FileRef>`,
    `                  <HasRelativePath Value="false" />`,
    `                  <Path Value="${normPath}" />`,
    `                  <Type Value="1" />`,
    `                </FileRef>`,
    `              </SampleRef>`,
    `            </AudioClip>`
  ].join('\n')
}

function renderAudioTrackXml(params: {
  trackId: number
  name: string
  clipsXml: string[]
}): string {
  const { trackId, name, clipsXml } = params
  return [
    `      <AudioTrack Id="${trackId}">`,
    `        <Name>`,
    `          <EffectiveName Value="${escapeXml(name)}" />`,
    `          <UserName Value="${escapeXml(name)}" />`,
    `        </Name>`,
    `        <DeviceChain>`,
    `          <MainSequencer>`,
    `            <Sample>`,
    `              <ArrangerAutomation>`,
    `                <Events>`,
    ...clipsXml,
    `                </Events>`,
    `              </ArrangerAutomation>`,
    `            </Sample>`,
    `          </MainSequencer>`,
    `        </DeviceChain>`,
    `      </AudioTrack>`
  ].join('\n')
}

export function buildAbletonLiveSetXml(input: AbletonExportProjectInput): string {
  const masterBpm =
    Number.isFinite(input.masterBpm) && input.masterBpm >= 20 && input.masterBpm <= 300
      ? Number(input.masterBpm.toFixed(2))
      : 124
  const secToBeats = (sec: number) => Math.max(0, (sec * masterBpm) / 60)

  const tracksByLane = new Map<number, AbletonExportTrackClip[]>()
  for (const clip of input.tracks) {
    if (!clip.filePath || !(clip.durationSec > 0)) continue
    const lane = Number.isInteger(clip.laneIndex) && clip.laneIndex >= 0 ? clip.laneIndex : 0
    const list = tracksByLane.get(lane) ?? []
    list.push(clip)
    tracksByLane.set(lane, list)
  }

  const samplesByLane = new Map<number, AbletonExportSampleClip[]>()
  for (const sample of input.sampleClips ?? []) {
    if (!sample.filePath || !(sample.durationSec > 0)) continue
    const lane = Number.isInteger(sample.laneIndex) && sample.laneIndex >= 0 ? sample.laneIndex : 0
    const list = samplesByLane.get(lane) ?? []
    list.push(sample)
    samplesByLane.set(lane, list)
  }

  const audioTracksXml: string[] = []
  let nextTrackId = 1
  let nextClipId = 1

  const sortedDeckLanes = [...tracksByLane.keys()].sort((a, b) => a - b)
  if (!sortedDeckLanes.length) sortedDeckLanes.push(0)
  for (const lane of sortedDeckLanes) {
    const laneClips = (tracksByLane.get(lane) ?? []).slice().sort((a, b) => a.startSec - b.startSec)
    const deckLetter = String.fromCharCode(65 + (lane % 26))
    const clipsXml = laneClips.map((clip) => {
      const startBeat = secToBeats(clip.startSec)
      const lengthBeats = secToBeats(clip.durationSec)
      const sourceStart = Math.max(0, clip.sourceStartSec ?? 0)
      const sourceEnd = Math.max(
        sourceStart + 0.05,
        sourceStart + (clip.sourceDurationSec > 0 ? clip.sourceDurationSec : clip.durationSec)
      )
      return renderAudioClipXml({
        clipId: nextClipId++,
        title: clip.title,
        filePath: clip.filePath,
        startBeat,
        endBeat: startBeat + lengthBeats,
        loopStartBeat: 0,
        loopEndBeat: lengthBeats,
        sourceStartSec: sourceStart,
        sourceEndSec: sourceEnd,
        pitchSemitones: clip.pitchSemitones ?? 0,
        fadeInBeats: secToBeats(clip.fadeInSec ?? 0),
        fadeOutBeats: secToBeats(clip.fadeOutSec ?? 0)
      })
    })
    audioTracksXml.push(
      renderAudioTrackXml({
        trackId: nextTrackId++,
        name: `Deck ${deckLetter}`,
        clipsXml
      })
    )
  }

  const sortedSampleLanes = [...samplesByLane.keys()].sort((a, b) => a - b)
  for (const lane of sortedSampleLanes) {
    const laneSamples = (samplesByLane.get(lane) ?? [])
      .slice()
      .sort((a, b) => a.startSec - b.startSec)
    const clipsXml = laneSamples.map((clip) => {
      const startBeat = secToBeats(clip.startSec)
      const lengthBeats = secToBeats(clip.durationSec)
      const sourceStart = Math.max(0, clip.sourceStartSec)
      const sourceEnd = sourceStart + clip.durationSec
      return renderAudioClipXml({
        clipId: nextClipId++,
        title: clip.title,
        filePath: clip.filePath,
        startBeat,
        endBeat: startBeat + lengthBeats,
        loopStartBeat: 0,
        loopEndBeat: lengthBeats,
        sourceStartSec: sourceStart,
        sourceEndSec: sourceEnd,
        pitchSemitones: 0,
        fadeInBeats: secToBeats(clip.fadeInSec ?? 0),
        fadeOutBeats: secToBeats(clip.fadeOutSec ?? 0)
      })
    })
    audioTracksXml.push(
      renderAudioTrackXml({
        trackId: nextTrackId++,
        name: `Sample ${lane + 1}`,
        clipsXml
      })
    )
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Ableton MajorVersion="5" MinorVersion="11.0_433" SchemaChangeCount="3" Creator="FRKB Track Studio" Revision="">`,
    `  <LiveSet>`,
    `    <NextPointeeId Value="${nextTrackId + nextClipId + 100}" />`,
    `    <OverwriteProtectionNumber Value="2816" />`,
    `    <Annotation Value="${escapeXml(input.projectName)}" />`,
    `    <Tracks>`,
    ...audioTracksXml,
    `    </Tracks>`,
    `    <MasterTrack>`,
    `      <Name>`,
    `        <EffectiveName Value="Master" />`,
    `        <UserName Value="Master" />`,
    `      </Name>`,
    `      <DeviceChain>`,
    `        <Mixer>`,
    `          <Tempo>`,
    `            <Manual Value="${formatNum(masterBpm)}" />`,
    `          </Tempo>`,
    `        </Mixer>`,
    `      </DeviceChain>`,
    `    </MasterTrack>`,
    `  </LiveSet>`,
    `</Ableton>`,
    ''
  ].join('\n')
}
