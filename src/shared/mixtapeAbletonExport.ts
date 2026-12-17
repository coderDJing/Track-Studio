export type AbletonAutomationPoint = {
  sec: number
  gain: number
}

export type AbletonTempoPoint = {
  sec: number
  bpm: number
}

export type AbletonStemId = 'vocal' | 'drums' | 'bass' | 'inst'

export type AbletonTrackStemInput = {
  filePath: string
  volumeEnvelope?: AbletonAutomationPoint[]
}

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
  volumeEnvelope?: AbletonAutomationPoint[]
  eqEnvelopes?: {
    low?: AbletonAutomationPoint[]
    mid?: AbletonAutomationPoint[]
    high?: AbletonAutomationPoint[]
  }
  stems?: Partial<Record<AbletonStemId, AbletonTrackStemInput>>
}

export type AbletonExportSampleClip = {
  id: string
  title: string
  filePath: string
  laneIndex: number
  isVoiceoverLane?: boolean
  startSec: number
  durationSec: number
  sourceStartSec: number
  gainDb?: number
  fadeInSec?: number
  fadeOutSec?: number
  volumeEnvelope?: AbletonAutomationPoint[]
}

export type AbletonExportProjectInput = {
  projectName: string
  masterBpm: number
  tempoEnvelope?: AbletonTempoPoint[]
  tracks: AbletonExportTrackClip[]
  sampleClips?: AbletonExportSampleClip[]
}

const ABLETON_UNITY_FADER = 0.85
const STEM_ORDER: readonly { id: AbletonStemId; label: string }[] = [
  { id: 'vocal', label: 'Vocals' },
  { id: 'drums', label: 'Drums' },
  { id: 'bass', label: 'Bass' },
  { id: 'inst', label: 'Inst' }
]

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

function clampBpm(bpm: number, fallback = 124): number {
  return Number.isFinite(bpm) && bpm >= 20 && bpm <= 300 ? Number(bpm.toFixed(3)) : fallback
}

export function buildAbletonSecToBeatsMapper(
  masterBpm: number,
  tempoEnvelope?: readonly AbletonTempoPoint[]
): (sec: number) => number {
  const valid = (tempoEnvelope ?? [])
    .filter(
      (pt) => Number.isFinite(pt.sec) && pt.sec >= 0 && Number.isFinite(pt.bpm) && pt.bpm >= 20
    )
    .map((pt) => ({ sec: pt.sec, bpm: clampBpm(pt.bpm, masterBpm) }))
    .sort((a, b) => a.sec - b.sec)

  if (valid.length <= 1) {
    const bpm = valid[0]?.bpm ?? masterBpm
    return (sec: number) => Math.max(0, (Math.max(0, sec) * bpm) / 60)
  }

  const cumulativeBeats: number[] = [0]
  if (valid[0].sec > 0) {
    valid.unshift({ sec: 0, bpm: valid[0].bpm })
  }
  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1]
    const curr = valid[i]
    const dt = Math.max(0, curr.sec - prev.sec)
    const avgBpm = (prev.bpm + curr.bpm) * 0.5
    cumulativeBeats.push(cumulativeBeats[i - 1] + (dt * avgBpm) / 60)
  }

  return (rawSec: number) => {
    const sec = Math.max(0, rawSec)
    const lastIdx = valid.length - 1
    if (sec >= valid[lastIdx].sec) {
      return cumulativeBeats[lastIdx] + ((sec - valid[lastIdx].sec) * valid[lastIdx].bpm) / 60
    }
    for (let i = 1; i < valid.length; i++) {
      if (sec <= valid[i].sec) {
        const prev = valid[i - 1]
        const curr = valid[i]
        const span = curr.sec - prev.sec
        if (span <= 1e-6) return cumulativeBeats[i]
        const ratio = (sec - prev.sec) / span
        const bpmAtSec = prev.bpm + (curr.bpm - prev.bpm) * ratio
        const avgBpm = (prev.bpm + bpmAtSec) * 0.5
        return cumulativeBeats[i - 1] + ((sec - prev.sec) * avgBpm) / 60
      }
    }
    return (sec * masterBpm) / 60
  }
}

function sampleLinearPointsAt(
  points: readonly AbletonAutomationPoint[] | undefined,
  sec: number
): number {
  if (!points?.length) return 1
  if (sec <= points[0].sec) return points[0].gain
  const last = points[points.length - 1]
  if (sec >= last.sec) return last.gain
  for (let i = 1; i < points.length; i++) {
    const right = points[i]
    if (sec <= right.sec) {
      const left = points[i - 1]
      const span = right.sec - left.sec
      if (span <= 1e-6) return right.gain
      return left.gain + ((sec - left.sec) / span) * (right.gain - left.gain)
    }
  }
  return last.gain
}

function multiplyLocalEnvelopes(
  a?: readonly AbletonAutomationPoint[],
  b?: readonly AbletonAutomationPoint[]
): AbletonAutomationPoint[] | undefined {
  if (!a?.length && !b?.length) return undefined
  if (!a?.length) return b ? [...b] : undefined
  if (!b?.length) return [...a]
  const times = [
    ...new Set([
      ...a.map((p) => Number(p.sec.toFixed(4))),
      ...b.map((p) => Number(p.sec.toFixed(4)))
    ])
  ].sort((x, y) => x - y)
  return times.map((sec) => ({
    sec,
    gain: Math.max(0, Math.min(2, sampleLinearPointsAt(a, sec) * sampleLinearPointsAt(b, sec)))
  }))
}

type BeatAutomationEvent = { beat: number; value: number }

function buildLaneBeatAutomationEvents(
  clips: readonly {
    startSec: number
    durationSec: number
    points?: readonly AbletonAutomationPoint[]
  }[],
  secToBeats: (sec: number) => number,
  scaleFactor: number,
  defaultUnityGain = 1
): BeatAutomationEvent[] {
  const hasAnyNonUnity = clips.some((c) =>
    c.points?.some((pt) => Number.isFinite(pt.gain) && Math.abs(pt.gain - defaultUnityGain) > 0.002)
  )
  if (!hasAnyNonUnity) return []

  const events: BeatAutomationEvent[] = []
  for (const clip of clips) {
    const startSec = Math.max(0, clip.startSec)
    const endSec = startSec + Math.max(0.01, clip.durationSec)
    const rawPts = (clip.points ?? [])
      .filter((p) => Number.isFinite(p.sec) && Number.isFinite(p.gain))
      .map((p) => ({
        sec: Math.max(0, Math.min(clip.durationSec, p.sec)),
        gain: Math.max(0, Math.min(2, p.gain))
      }))
      .sort((a, b) => a.sec - b.sec)

    if (!rawPts.length) {
      events.push({ beat: secToBeats(startSec), value: defaultUnityGain * scaleFactor })
      events.push({ beat: secToBeats(endSec), value: defaultUnityGain * scaleFactor })
      continue
    }
    if (rawPts[0].sec > 0.005) {
      events.push({ beat: secToBeats(startSec), value: rawPts[0].gain * scaleFactor })
    }
    for (const pt of rawPts) {
      events.push({ beat: secToBeats(startSec + pt.sec), value: pt.gain * scaleFactor })
    }
    const tail = rawPts[rawPts.length - 1]
    if (tail.sec < clip.durationSec - 0.005) {
      events.push({ beat: secToBeats(endSec), value: tail.gain * scaleFactor })
    }
  }
  return events.sort((a, b) => a.beat - b.beat)
}

function renderAutomationEnvelopeXml(
  envelopeId: number,
  pointeeId: number,
  events: readonly BeatAutomationEvent[]
): string {
  const floatEvents = events.map(
    (ev, idx) =>
      `              <FloatEvent Id="${idx + 1}" Time="${formatNum(ev.beat)}" Value="${formatNum(ev.value)}" />`
  )
  return [
    `          <AutomationEnvelope Id="${envelopeId}">`,
    `            <EnvelopeTarget>`,
    `              <PointeeId Value="${pointeeId}" />`,
    `            </EnvelopeTarget>`,
    `            <Automation>`,
    `              <Events>`,
    ...floatEvents,
    `              </Events>`,
    `            </Automation>`,
    `          </AutomationEnvelope>`
  ].join('\n')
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
  clipGainLinear?: number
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
    fadeOutBeats,
    clipGainLinear
  } = params
  const normPath = escapeXml(normalizeAbletonPath(filePath))
  const safeTitle = escapeXml(title)
  const hasFades = fadeInBeats > 0.001 || fadeOutBeats > 0.001
  const volumeLine =
    typeof clipGainLinear === 'number' &&
    Number.isFinite(clipGainLinear) &&
    Math.abs(clipGainLinear - 1) > 0.002
      ? [`              <Volume Value="${formatNum(Math.max(0, Math.min(2, clipGainLinear)))}" />`]
      : []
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
    ...volumeLine,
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
  allocPointeeId: () => number
  volumeEvents?: BeatAutomationEvent[]
  eqLowEvents?: BeatAutomationEvent[]
  eqMidEvents?: BeatAutomationEvent[]
  eqHighEvents?: BeatAutomationEvent[]
}): string {
  const {
    trackId,
    name,
    clipsXml,
    allocPointeeId,
    volumeEvents = [],
    eqLowEvents = [],
    eqMidEvents = [],
    eqHighEvents = []
  } = params

  const volTargetId = allocPointeeId()
  const hasEq = eqLowEvents.length > 0 || eqMidEvents.length > 0 || eqHighEvents.length > 0
  const lowTargetId = hasEq ? allocPointeeId() : 0
  const midTargetId = hasEq ? allocPointeeId() : 0
  const highTargetId = hasEq ? allocPointeeId() : 0

  const envelopesXml: string[] = []
  if (volumeEvents.length > 0) {
    envelopesXml.push(
      renderAutomationEnvelopeXml(envelopesXml.length + 1, volTargetId, volumeEvents)
    )
  }
  if (eqLowEvents.length > 0) {
    envelopesXml.push(
      renderAutomationEnvelopeXml(envelopesXml.length + 1, lowTargetId, eqLowEvents)
    )
  }
  if (eqMidEvents.length > 0) {
    envelopesXml.push(
      renderAutomationEnvelopeXml(envelopesXml.length + 1, midTargetId, eqMidEvents)
    )
  }
  if (eqHighEvents.length > 0) {
    envelopesXml.push(
      renderAutomationEnvelopeXml(envelopesXml.length + 1, highTargetId, eqHighEvents)
    )
  }

  const devicesBlock = hasEq
    ? [
        `          <DeviceChain>`,
        `            <Devices>`,
        `              <FilterEQ3 Id="1">`,
        `                <On><Manual Value="true" /></On>`,
        `                <GainLo>`,
        `                  <Manual Value="1" />`,
        `                  <AutomationTarget Id="${lowTargetId}" />`,
        `                </GainLo>`,
        `                <GainMid>`,
        `                  <Manual Value="1" />`,
        `                  <AutomationTarget Id="${midTargetId}" />`,
        `                </GainMid>`,
        `                <GainHi>`,
        `                  <Manual Value="1" />`,
        `                  <AutomationTarget Id="${highTargetId}" />`,
        `                </GainHi>`,
        `              </FilterEQ3>`,
        `            </Devices>`,
        `          </DeviceChain>`
      ]
    : []

  const automationBlock =
    envelopesXml.length > 0
      ? [
          `        <AutomationEnvelopes>`,
          `          <Envelopes>`,
          ...envelopesXml,
          `          </Envelopes>`,
          `        </AutomationEnvelopes>`
        ]
      : []

  return [
    `      <AudioTrack Id="${trackId}">`,
    `        <Name>`,
    `          <EffectiveName Value="${escapeXml(name)}" />`,
    `          <UserName Value="${escapeXml(name)}" />`,
    `        </Name>`,
    ...automationBlock,
    `        <DeviceChain>`,
    `          <Mixer>`,
    `            <Volume>`,
    `              <Manual Value="${formatNum(ABLETON_UNITY_FADER)}" />`,
    `              <AutomationTarget Id="${volTargetId}" />`,
    `            </Volume>`,
    `          </Mixer>`,
    `          <MainSequencer>`,
    `            <Sample>`,
    `              <ArrangerAutomation>`,
    `                <Events>`,
    ...clipsXml,
    `                </Events>`,
    `              </ArrangerAutomation>`,
    `            </Sample>`,
    `          </MainSequencer>`,
    ...devicesBlock,
    `        </DeviceChain>`,
    `      </AudioTrack>`
  ].join('\n')
}

function hasCompleteFourStems(
  stems?: Partial<Record<AbletonStemId, AbletonTrackStemInput>>
): stems is Record<AbletonStemId, AbletonTrackStemInput> {
  if (!stems) return false
  return STEM_ORDER.every((item) => Boolean(stems[item.id]?.filePath?.trim()))
}

export function buildAbletonLiveSetXml(input: AbletonExportProjectInput): string {
  const masterBpm = clampBpm(input.masterBpm, 124)
  const secToBeats = buildAbletonSecToBeatsMapper(masterBpm, input.tempoEnvelope)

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
  let nextPointeeId = 1000
  const allocPointeeId = () => nextPointeeId++

  const sortedDeckLanes = [...tracksByLane.keys()].sort((a, b) => a - b)
  if (!sortedDeckLanes.length) sortedDeckLanes.push(0)

  for (const lane of sortedDeckLanes) {
    const laneClips = (tracksByLane.get(lane) ?? []).slice().sort((a, b) => a.startSec - b.startSec)
    const deckLetter = String.fromCharCode(65 + (lane % 26))
    const fullTrackClips = laneClips.filter((clip) => !hasCompleteFourStems(clip.stems))
    const stemTrackClips = laneClips.filter((clip) => hasCompleteFourStems(clip.stems))

    if (fullTrackClips.length > 0 || stemTrackClips.length === 0) {
      const clipsXml = fullTrackClips.map((clip) => {
        const startBeat = secToBeats(clip.startSec)
        const endBeat = secToBeats(clip.startSec + clip.durationSec)
        const lengthBeats = Math.max(0.01, endBeat - startBeat)
        const sourceStart = Math.max(0, clip.sourceStartSec ?? 0)
        const sourceEnd = Math.max(
          sourceStart + 0.05,
          sourceStart + (clip.sourceDurationSec > 0 ? clip.sourceDurationSec : clip.durationSec)
        )
        const hasVolAutomation = clip.volumeEnvelope?.some((pt) => Math.abs(pt.gain - 1) > 0.002)
        return renderAudioClipXml({
          clipId: nextClipId++,
          title: clip.title,
          filePath: clip.filePath,
          startBeat,
          endBeat,
          loopStartBeat: 0,
          loopEndBeat: lengthBeats,
          sourceStartSec: sourceStart,
          sourceEndSec: sourceEnd,
          pitchSemitones: clip.pitchSemitones ?? 0,
          fadeInBeats: hasVolAutomation
            ? 0
            : Math.max(0, secToBeats(clip.startSec + (clip.fadeInSec ?? 0)) - startBeat),
          fadeOutBeats: hasVolAutomation
            ? 0
            : Math.max(
                0,
                endBeat - secToBeats(clip.startSec + clip.durationSec - (clip.fadeOutSec ?? 0))
              )
        })
      })

      audioTracksXml.push(
        renderAudioTrackXml({
          trackId: nextTrackId++,
          name: `Deck ${deckLetter}`,
          clipsXml,
          allocPointeeId,
          volumeEvents: buildLaneBeatAutomationEvents(
            fullTrackClips.map((c) => ({
              startSec: c.startSec,
              durationSec: c.durationSec,
              points: c.volumeEnvelope
            })),
            secToBeats,
            ABLETON_UNITY_FADER
          ),
          eqLowEvents: buildLaneBeatAutomationEvents(
            fullTrackClips.map((c) => ({
              startSec: c.startSec,
              durationSec: c.durationSec,
              points: c.eqEnvelopes?.low
            })),
            secToBeats,
            1
          ),
          eqMidEvents: buildLaneBeatAutomationEvents(
            fullTrackClips.map((c) => ({
              startSec: c.startSec,
              durationSec: c.durationSec,
              points: c.eqEnvelopes?.mid
            })),
            secToBeats,
            1
          ),
          eqHighEvents: buildLaneBeatAutomationEvents(
            fullTrackClips.map((c) => ({
              startSec: c.startSec,
              durationSec: c.durationSec,
              points: c.eqEnvelopes?.high
            })),
            secToBeats,
            1
          )
        })
      )
    }

    if (stemTrackClips.length > 0) {
      for (const stemSpec of STEM_ORDER) {
        const clipsXml = stemTrackClips.map((clip) => {
          const stemInfo = clip.stems![stemSpec.id]!
          const startBeat = secToBeats(clip.startSec)
          const endBeat = secToBeats(clip.startSec + clip.durationSec)
          const lengthBeats = Math.max(0.01, endBeat - startBeat)
          const sourceStart = Math.max(0, clip.sourceStartSec ?? 0)
          const sourceEnd = Math.max(
            sourceStart + 0.05,
            sourceStart + (clip.sourceDurationSec > 0 ? clip.sourceDurationSec : clip.durationSec)
          )
          return renderAudioClipXml({
            clipId: nextClipId++,
            title: `${clip.title} (${stemSpec.label})`,
            filePath: stemInfo.filePath,
            startBeat,
            endBeat,
            loopStartBeat: 0,
            loopEndBeat: lengthBeats,
            sourceStartSec: sourceStart,
            sourceEndSec: sourceEnd,
            pitchSemitones: clip.pitchSemitones ?? 0,
            fadeInBeats: 0,
            fadeOutBeats: 0
          })
        })

        audioTracksXml.push(
          renderAudioTrackXml({
            trackId: nextTrackId++,
            name: `Deck ${deckLetter} · ${stemSpec.label}`,
            clipsXml,
            allocPointeeId,
            volumeEvents: buildLaneBeatAutomationEvents(
              stemTrackClips.map((c) => ({
                startSec: c.startSec,
                durationSec: c.durationSec,
                points: multiplyLocalEnvelopes(
                  c.volumeEnvelope,
                  c.stems![stemSpec.id]?.volumeEnvelope
                )
              })),
              secToBeats,
              ABLETON_UNITY_FADER
            ),
            eqLowEvents: buildLaneBeatAutomationEvents(
              stemTrackClips.map((c) => ({
                startSec: c.startSec,
                durationSec: c.durationSec,
                points: c.eqEnvelopes?.low
              })),
              secToBeats,
              1
            ),
            eqMidEvents: buildLaneBeatAutomationEvents(
              stemTrackClips.map((c) => ({
                startSec: c.startSec,
                durationSec: c.durationSec,
                points: c.eqEnvelopes?.mid
              })),
              secToBeats,
              1
            ),
            eqHighEvents: buildLaneBeatAutomationEvents(
              stemTrackClips.map((c) => ({
                startSec: c.startSec,
                durationSec: c.durationSec,
                points: c.eqEnvelopes?.high
              })),
              secToBeats,
              1
            )
          })
        )
      }
    }
  }

  const sortedSampleLanes = [...samplesByLane.keys()].sort((a, b) => a - b)
  for (const lane of sortedSampleLanes) {
    const laneSamples = (samplesByLane.get(lane) ?? [])
      .slice()
      .sort((a, b) => a.startSec - b.startSec)
    const isVoiceover = laneSamples.some((c) => c.isVoiceoverLane) || lane === 10
    const clipsXml = laneSamples.map((clip) => {
      const startBeat = secToBeats(clip.startSec)
      const endBeat = secToBeats(clip.startSec + clip.durationSec)
      const lengthBeats = Math.max(0.01, endBeat - startBeat)
      const sourceStart = Math.max(0, clip.sourceStartSec)
      const sourceEnd = sourceStart + clip.durationSec
      const clipGainLinear =
        typeof clip.gainDb === 'number' && Number.isFinite(clip.gainDb)
          ? Math.pow(10, clip.gainDb / 20)
          : 1
      return renderAudioClipXml({
        clipId: nextClipId++,
        title: clip.title,
        filePath: clip.filePath,
        startBeat,
        endBeat,
        loopStartBeat: 0,
        loopEndBeat: lengthBeats,
        sourceStartSec: sourceStart,
        sourceEndSec: sourceEnd,
        pitchSemitones: 0,
        fadeInBeats: Math.max(0, secToBeats(clip.startSec + (clip.fadeInSec ?? 0)) - startBeat),
        fadeOutBeats: Math.max(
          0,
          endBeat - secToBeats(clip.startSec + clip.durationSec - (clip.fadeOutSec ?? 0))
        ),
        clipGainLinear
      })
    })
    audioTracksXml.push(
      renderAudioTrackXml({
        trackId: nextTrackId++,
        name: isVoiceover ? 'Voiceover' : `Sample ${lane + 1}`,
        clipsXml,
        allocPointeeId,
        volumeEvents: buildLaneBeatAutomationEvents(
          laneSamples.map((c) => ({
            startSec: c.startSec,
            durationSec: c.durationSec,
            points: c.volumeEnvelope
          })),
          secToBeats,
          ABLETON_UNITY_FADER
        )
      })
    )
  }

  const masterTempoTargetId = allocPointeeId()
  const validTempoPts = (input.tempoEnvelope ?? [])
    .filter(
      (pt) => Number.isFinite(pt.sec) && pt.sec >= 0 && Number.isFinite(pt.bpm) && pt.bpm >= 20
    )
    .sort((a, b) => a.sec - b.sec)
  const hasDynamicTempo =
    validTempoPts.length > 1 &&
    validTempoPts.some((pt) => Math.abs(pt.bpm - validTempoPts[0].bpm) > 0.01)
  const masterTempoAutomationXml = hasDynamicTempo
    ? [
        `      <AutomationEnvelopes>`,
        `        <Envelopes>`,
        renderAutomationEnvelopeXml(
          1,
          masterTempoTargetId,
          validTempoPts.map((pt) => ({
            beat: secToBeats(pt.sec),
            value: clampBpm(pt.bpm, masterBpm)
          }))
        ),
        `        </Envelopes>`,
        `      </AutomationEnvelopes>`
      ]
    : []

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Ableton MajorVersion="5" MinorVersion="11.0_433" SchemaChangeCount="3" Creator="FRKB Track Studio" Revision="">`,
    `  <LiveSet>`,
    `    <NextPointeeId Value="${nextPointeeId + 100}" />`,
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
    ...masterTempoAutomationXml,
    `      <DeviceChain>`,
    `        <Mixer>`,
    `          <Tempo>`,
    `            <Manual Value="${formatNum(masterBpm)}" />`,
    `            <AutomationTarget Id="${masterTempoTargetId}" />`,
    `          </Tempo>`,
    `        </Mixer>`,
    `      </DeviceChain>`,
    `    </MasterTrack>`,
    `  </LiveSet>`,
    `</Ableton>`,
    ''
  ].join('\n')
}
