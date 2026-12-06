import {
  mashupSearchSource,
  mashupQueryAudio,
  mashupSourceAudioCache,
  type SearchSource
} from './mashupSearchSource'
import { joinedVocalEnding, type VocalEndingTiming } from './mashupVocalEnding'
import { stereoPcm } from './timelineStemWindows'
import { joinMashupContinuation, sumMashupParts } from './mashupAudio'
import { lastBackingSwapBeat } from '@shared/mixtapeBackingSwap'
import { prepareBackingParts, swapMashupPair, type BackingParts } from './mashupBackingSwap'
import { insertFollowingMashup } from './insertFollowingMashup'
import { newMashupProject } from './newMashupProject'
import type { MashupSourcePhrases, SourcePhrase } from './mashupSourcePhrases'
import { assessMashupBars } from './mashupFitDetails'
import { mashupRuleScore, mashupShortlist, unindexedSourcePairs } from './mashupRanking'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import { ref, shallowRef, watch, onScopeDispose } from 'vue'
import {
  defaultMashupLimits,
  type LibraryMatch,
  type LibraryMatchProgress,
  type MatchSource,
  type LibraryMatchRequest
} from '@shared/mixtapeLibraryMatch'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec
} from './mixtapeGlobalTempoState'
import type { TimelineTrackLayout } from './types'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import {
  insertMashup,
  prepareMashupPair,
  type Role,
  type MashupPair,
  type RecordEdit
} from './mashupPair'

type PhraseSettings = {
  targetTrack?: TimelineTrackLayout['track']
  bars?: number
  source?: MashupSourcePhrases
  useAuto?: boolean
  choice?: number
  clickedBars?: number
}

export function useLibraryBackings(
  mix: ReturnType<typeof useMixtape>,
  record: RecordEdit,
  showToast: (message: string) => void
) {
  const title = ref(''),
    matches = shallowRef<LibraryMatch[]>([]),
    selected = ref(-1)
  const role = ref<Role>('instrumental'),
    fit = ref<Record<number, (number | null)[]>>({})
  const details = ref<Record<number, MashupPair['details']>>({})
  const status = ref<
    | 'scanSource'
    | 'noSourcePhrase'
    | 'noVocalPhrase'
    | 'search'
    | 'ready'
    | 'empty'
    | 'render'
    | 'playing'
    | 'error'
    | 'tooLong'
    | 'needTempo'
    | 'saving'
    | 'applied'
    | 'occupied'
    | 'lockedInsert'
    | 'insertedAfter'
    | 'projectCreated'
    | 'projectFailed'
    | 'inserted'
  >('ready')
  const savingTrack = ref(false)
  const barCount = ref(0),
    available = ref(false)
  let generation = 0,
    selection = 0,
    bpm = 0,
    duration = 0
  const handoff = shallowRef<{ start: number; tracks: string[]; lanes: number[] }>()
  let sourceItem: TimelineTrackLayout | undefined
  const projectIds = new Map<string, string>()
  let reviewStart = 0
  let starts: number[] = []
  let voice: AudioBufferSourceNode | undefined
  let clip: MixtapeSampleClip | undefined
  const local = mashupSourceAudioCache(mix)
  let sources: SearchSource[] = []
  function activateSource(ctx: SearchSource) {
    clip = ctx.clip
    starts = ctx.starts
    bpm = ctx.bpm
    duration = ctx.duration
    reviewStart = ctx.reviewStart
    endingTiming = ctx.endingTiming
    handoff.value = ctx.handoff
    title.value = ctx.title
    beats.value = ctx.beats
  }
  function rowSource(index: number) {
    return sources[matches.value[index]?.sourceChoice ?? 0]
  }
  let preparing: { index: number; task: Promise<MashupPair> } | undefined
  const beats = shallowRef<number[]>([])
  const swapBeat = ref<number | null>(null)
  let endingTiming: VocalEndingTiming | undefined
  const endingEnabled = ref(false)
  let swapped: MashupPair | undefined
  let adjusted: MashupPair | undefined, alternate: BackingParts | undefined
  let loadingAlternate = false
  let loadingContinuation = false
  function clearSwap() {
    adjusted = undefined
    swapped = undefined
    endingEnabled.value = false
    alternate = undefined
    swapBeat.value = null
    if (loadingAlternate)
      void window.electron.ipcRenderer
        .invoke('mixtape:library-backing', { alternate: true, cancel: true })
        .catch(() => {})
    loadingAlternate = false
  }
  const cache = new Map<number, MashupPair>()
  const ranking = shallowRef<Record<number, number>>({})
  const scoring = ref(false)
  const scoringFailed = ref(false)
  let controller = new AbortController()
  function stop() {
    if (loadingContinuation) {
      loadingContinuation = false
      void window.electron.ipcRenderer
        .invoke('mixtape:library-backing', { continuation: true, cancel: true })
        .catch(() => {})
    }
    if (!voice) return
    voice.onended = null
    voice.stop()
    voice.disconnect()
    voice = undefined
  }
  const limits = ref({ ...defaultMashupLimits })
  const scope = ref<'library' | 'project'>('library')
  const fixedTarget = ref(false)
  const automatic = ref(false)
  const scanPercent = ref(0)
  const sourceChoices = shallowRef<SourcePhrase[]>([])
  const sourceIndex = ref(-1)
  const autoAvailable = ref(false)
  const trackEntry = ref(false)
  const phraseBars = ref(0)
  const availableBars = ref<number[]>([])
  function setPhraseBars(bars: number) {
    if (
      status.value === 'saving' ||
      bars === phraseBars.value ||
      (bars && !availableBars.value.includes(bars))
    )
      return
    phraseBars.value = bars
    sourceIndex.value = -1
    void reopen?.()
  }
  let reopen: ((target?: Role) => Promise<void>) | undefined
  watch(
    [limits, scope],
    () => {
      if (status.value !== 'saving') void reopen?.()
    },
    { deep: true }
  )
  let scanEntry: ((path: string, choice: number) => Promise<void>) | undefined
  const scanningEntry = ref('')
  const entryFailed = ref(false)
  const libraryProgress = shallowRef<LibraryMatchProgress>()
  let libraryRequestId: string | undefined
  function onProgress(_event: unknown, event: LibraryMatchProgress) {
    if (event.requestId === libraryRequestId) libraryProgress.value = event
  }
  window.electron.ipcRenderer.on('mixtape:library-match-progress', onProgress)
  function close() {
    if (libraryRequestId)
      void window.electron.ipcRenderer
        .invoke('mixtape:library-matches', { cancel: true })
        .catch(() => {})
    libraryRequestId = undefined
    libraryProgress.value = undefined
    scanEntry = undefined
    if (scanningEntry.value)
      void window.electron.ipcRenderer
        .invoke('mixtape:library-matches', { scanVocalEntry: true, cancel: true })
        .catch(() => {})
    scanningEntry.value = ''
    entryFailed.value = false
    reopen = undefined
    generation++
    selection++
    stop()
    if (preparing)
      void window.electron.ipcRenderer
        .invoke('mixtape:library-backing', { cancel: true })
        .catch(() => {})
    preparing = undefined
    clearSwap()
    beats.value = []
    sources = []
    local.clear()
    clip = undefined
    sourceItem = undefined
    projectIds.clear()
    cache.clear()
    controller.abort()
    controller = new AbortController()
    ranking.value = {}
    scoring.value = false
    scoringFailed.value = false
    matches.value = []
    selected.value = -1
    details.value = {}
    fit.value = {}
    available.value = false
    handoff.value = undefined
    title.value = ''
    status.value = 'ready'
  }
  function prepare(index: number): Promise<MashupPair> {
    const cached = cache.get(index)
    if (cached) return Promise.resolve(cached)
    if (preparing?.index === index) return preparing.task
    const token = generation,
      match = matches.value[index]
    if (!clip || !match) return Promise.reject(Error('MIXTAPE_NO_MATCH'))
    const ctx = rowSource(index)
    const task = local
      .get(ctx, () => token !== generation)
      .then(async (audio) => {
        const stale = () => token !== generation || preparing?.task !== task
        if (stale()) throw Error('MIXTAPE_CANCELLED')
        const pair = await prepareMashupPair(
          audio,
          match,
          ctx.duration,
          ctx.bpm,
          role.value,
          ctx.starts,
          ctx.endingTiming,
          limits.value.pitch,
          stale
        )
        if (stale()) throw Error('MIXTAPE_CANCELLED')
        if (pair.pitch) {
          const rows = matches.value.slice()
          rows[index] = {
            ...rows[index],
            shift: pair.pitch.shift,
            phrasePitchMeasured: pair.pitch.measured
          }
          matches.value = rows
        }
        details.value[index] = pair.details
        fit.value[index] = pair.bars
        for (const key of cache.keys()) if (key !== selected.value) cache.delete(key)
        cache.set(index, pair)
        return pair
      })
      .finally(() => {
        if (preparing?.task === task) preparing = undefined
      })
    preparing = { index, task }
    return task
  }
  async function analyze(token: number) {
    const signal = controller.signal
    const scores: typeof ranking.value = {}
    scoring.value = matches.value.length > 0
    const ruleScore = (index: number) =>
      mashupRuleScore(
        assessMashupBars(fit.value[index], details.value[index] ?? []).rule,
        matches.value[index],
        limits.value.percent
      )
    async function render(index: number) {
      // A click takes priority over background stem preparation.
      while (!signal.aborted) {
        if (preparing) {
          await preparing.task.catch(() => {})
          continue
        }
        try {
          return await prepare(index)
        } catch {
          if (!preparing) return
        }
      }
    }
    try {
      const shortlist = mashupShortlist(matches.value, (i) => rowSource(i).duration)
      const unindexed = sources.length > 1 ? unindexedSourcePairs(matches.value) : []
      for (const index of new Set([...shortlist, ...unindexed])) {
        if (signal.aborted) return
        if (!fit.value[index]) await render(index)
        if (signal.aborted) return
        if (fit.value[index]) scores[index] = ruleScore(index)
        else scoringFailed.value = true
      }
    } catch (error) {
      if (!signal.aborted) {
        console.error('[mixtape] Mashup scoring failed', error)
        scoringFailed.value = true
      }
    } finally {
      if (generation === token && !signal.aborted) {
        ranking.value = scores
        scoring.value = false
      }
    }
  }
  async function open(
    item: TimelineTrackLayout,
    start: number,
    end: number,
    target: Role = 'instrumental',
    settings: PhraseSettings = {}
  ) {
    const {
      targetTrack,
      bars = 0,
      source,
      useAuto = false,
      choice = -1,
      clickedBars = bars
    } = settings
    close()
    phraseBars.value = bars
    trackEntry.value = !!source
    autoAvailable.value = !!source?.lengths.length
    automatic.value = useAuto
    sourceIndex.value = choice
    sourceChoices.value = []
    scanPercent.value = 0
    const clickedStart = start
    reopen = (next = target) => {
      const auto = automatic.value
      const count = auto ? phraseBars.value || 8 : useAuto ? clickedBars : phraseBars.value
      return open(item, clickedStart, end, next, {
        targetTrack,
        bars: count,
        source,
        useAuto: auto,
        choice: next === target ? sourceIndex.value : -1,
        clickedBars: useAuto ? clickedBars : bars
      })
    }
    fixedTarget.value = Boolean(targetTrack)
    mix.handleTransportStop()
    const token = generation
    title.value = mix.resolveTrackTitle(item.track)
    role.value = target
    sourceItem = item
    let phrase: SourcePhrase | undefined
    if (useAuto && source) {
      status.value = 'scanSource'
      availableBars.value = source.lengths
      try {
        const options = await source.choices(
          bars,
          target,
          () => token !== generation,
          (percent) => {
            if (token === generation) scanPercent.value = percent
          }
        )
        if (token !== generation) return
        sourceChoices.value = options
        if (!options.length) {
          status.value = target === 'instrumental' ? 'noVocalPhrase' : 'noSourcePhrase'
          return
        }
        sourceIndex.value = Math.min(choice, options.length - 1)
        phrase = options[sourceIndex.value]
        if (phrase) start = phrase.start
      } catch {
        if (token === generation) status.value = 'error'
        return
      }
    }
    const options = useAuto && source && sourceIndex.value < 0 ? sourceChoices.value : [phrase]
    const contexts: SearchSource[] = []
    for (const option of options) {
      const ctx = mashupSearchSource(
        mix,
        item,
        option?.start ?? start,
        end,
        target,
        bars,
        source,
        option,
        !!targetTrack
      )
      if (ctx.error) {
        status.value = ctx.error
        return
      }
      contexts.push(ctx)
    }
    sources = contexts
    activateSource(contexts[0])
    if (contexts.length > 1) title.value = mix.resolveTrackTitle(item.track)
    barCount.value = Math.max(...contexts.map((c) => c.starts.length))
    availableBars.value = contexts[0].availableBars
    status.value = 'search'
    const candidate = (track: TimelineTrackLayout['track']) => ({
      filePath: track.filePath,
      info: JSON.parse(
        JSON.stringify({
          title: track.title,
          artist: track.artist,
          bpm: track.originalBpm || track.bpm,
          key: track.originalKey || track.key,
          beatGridMap: track.beatGridMap,
          firstBeatMs: track.firstBeatMs,
          downbeatBeatOffset: track.downbeatBeatOffset,
          hotCues: track.hotCues,
          stemStatus: track.stemStatus,
          stemModel: track.stemModel,
          stemVocalPath: track.stemVocalPath,
          stemBassPath: track.stemBassPath,
          stemInstPath: track.stemInstPath,
          stemDrumsPath: track.stemDrumsPath,
          durationSec: mix.resolveTrackSourceDurationSeconds(track)
        })
      )
    })
    try {
      const queries: MatchSource[] = []
      for (const ctx of contexts) {
        const audio = targetTrack ? undefined : await local.get(ctx, () => token !== generation)
        if (token !== generation) return
        queries.push({
          bpm: ctx.bpm,
          duration: ctx.duration,
          sourcePosition: ctx.sourcePosition,
          phrase: audio && mashupQueryAudio(ctx, audio)
        })
      }
      libraryRequestId = crypto.randomUUID()
      const request = {
        ...queries[0],
        alternatives: queries.length > 1 ? queries.slice(1) : undefined,
        requestId: libraryRequestId,
        key: arrangementKey(item.track),
        filePath: item.track.mashupSourcePath || item.track.filePath,
        limits: { ...limits.value },
        target: targetTrack && candidate(targetTrack),
        candidates:
          !targetTrack && scope.value === 'project'
            ? mix.tracks.value
                .filter(
                  (track) =>
                    track.id !== item.track.id &&
                    (track.mashupSourcePath || track.filePath) !==
                      (item.track.mashupSourcePath || item.track.filePath)
                )
                .map(candidate)
            : undefined,
        role: target
      }
      const search = (req: LibraryMatchRequest): Promise<LibraryMatch[]> =>
        window.electron.ipcRenderer.invoke('mixtape:library-matches', req)
      const rows = await search(request)
      if (token !== generation) return
      libraryRequestId = undefined
      libraryProgress.value = undefined
      matches.value = rows.flatMap((row) =>
        row.placements?.length ? row.placements.map((point) => ({ ...row, ...point })) : [row]
      )
      status.value = rows.length ? 'ready' : 'empty'
      const scanned = new Set(
        rows.filter((row) => row.indexedFit !== undefined).map((row) => row.filePath)
      )
      let scanId = 0
      let scanningKey = ''
      const scannedChoices = new Set<string>()
      scanEntry = async (path, choice) => {
        const key = JSON.stringify([path, choice])
        if (
          scanned.has(path) ||
          scanningKey === key ||
          scannedChoices.has(key) ||
          token !== generation
        )
          return
        const id = ++scanId
        scanningKey = key
        scanningEntry.value = path
        entryFailed.value = false
        try {
          const projectTrack = mix.tracks.value.find((track) =>
            sameRendererFilePath(track.filePath, path)
          )
          const enriched = await search({
            ...request,
            ...queries[choice],
            alternatives: undefined,
            phrase: undefined,
            requestId: undefined,
            candidates: undefined,
            scanVocalEntry: true,
            target: projectTrack ? candidate(projectTrack) : { filePath: path, info: {} }
          })
          if (token !== generation || id !== scanId) return
          scannedChoices.add(key)
          const row = enriched?.[0]
          if (!row?.placements?.some((p) => p.vocalEntry)) return
          // Preserve row indices: selected audio, cached renders and scores all refer to them.
          const updated = matches.value.slice()
          for (const point of row.placements) {
            const index = updated.findIndex(
              (m) =>
                sameRendererFilePath(m.filePath, path) &&
                m.bar === point.bar &&
                (m.sourceChoice ?? 0) === choice
            )
            const match = { ...row, ...point, sourceChoice: choice }
            if (index < 0) updated.push(match)
            else
              updated[index] = {
                ...match,
                shift: updated[index].shift,
                indexedFit: updated[index].indexedFit,
                phrasePitchMeasured: updated[index].phrasePitchMeasured
              }
          }
          matches.value = updated
          controller.abort()
          controller = new AbortController()
          void analyze(token)
        } catch (error) {
          if (token === generation && id === scanId) {
            console.error('[mixtape] Candidate vocal analysis failed', error)
            entryFailed.value = true
          }
        } finally {
          if (token === generation && id === scanId) {
            scanningEntry.value = ''
            scanningKey = ''
          }
        }
      }
      void analyze(token)
      if (targetTrack && rows.length) void scanEntry(targetTrack.filePath, 0)
    } catch {
      if (token === generation) {
        status.value = 'error'
        libraryRequestId = undefined
        libraryProgress.value = undefined
      }
    }
  }
  async function listen(index: number, bar?: number) {
    if (!clip || status.value === 'saving') return
    stop()
    const token = ++selection
    if (bar === undefined && selected.value === index && status.value === 'playing') {
      status.value = 'ready'
      return
    }
    if (selected.value !== index) clearSwap()
    selected.value = index
    activateSource(rowSource(index))
    available.value = false
    status.value = 'render'
    try {
      const { context, output } = mix.transitionAudio.output()
      const [pair] = await Promise.all([adjusted ?? prepare(index), context.resume()])
      if (token !== selection) return
      available.value = true
      playPair(context, output, pair, starts[bar ?? 0] ?? 0)
      void scanEntry?.(matches.value[index].filePath, matches.value[index].sourceChoice ?? 0)
    } catch {
      if (token === selection) status.value = 'error'
    }
  }
  async function hearContinuation() {
    const index = selected.value,
      match = matches.value[index],
      pair = adjusted ?? cache.get(index)
    const left = match?.continuation?.remainingSec
    if (!match || !pair || !left || !available.value || status.value === 'saving') return
    stop()
    const token = ++selection
    available.value = false
    status.value = 'render'
    loadingContinuation = true
    try {
      const { context, output } = mix.transitionAudio.output()
      const speed = match.speed ?? bpm / match.bpm
      const start = match.start + duration * speed
      const [pcm] = await Promise.all([
        window.electron.ipcRenderer.invoke('mixtape:library-backing', {
          continuation: true,
          filePath: match.filePath,
          start,
          end: start + Math.min(left, (16 * 60) / bpm, 175 / speed) * speed,
          speed,
          shift: match.shift
        }),
        context.resume()
      ])
      if (token !== selection) return
      const buffer = await joinMashupContinuation(pair.mixed, starts.at(-1) ?? 0, stereoPcm(pcm))
      if (token === selection) playAudio(context, output, buffer, 0)
    } catch {
      if (token === selection) status.value = 'error'
    } finally {
      if (token === selection) {
        available.value = true
        loadingContinuation = false
      }
    }
  }
  function playPair(context: AudioContext, output: AudioNode, pair: MashupPair, offset: number) {
    playAudio(context, output, pair.mixed, offset)
  }
  function playAudio(
    context: AudioContext,
    output: AudioNode,
    buffer: AudioBuffer,
    offset: number
  ) {
    voice = context.createBufferSource()
    voice.buffer = buffer
    voice.connect(output)
    voice.onended = () => {
      voice?.disconnect()
      voice = undefined
      status.value = 'ready'
    }
    voice.start(0, offset)
    status.value = 'playing'
  }
  function withEnding(pair: MashupPair, enabled: boolean): MashupPair {
    if (!enabled || !pair.vocalEnding) return pair
    const vocal = joinedVocalEnding(pair.vocalEnding),
      backing = pair.parts[1]
    return { ...pair, parts: [vocal, backing], mixed: sumMashupParts(vocal, backing) }
  }
  async function setEnding(enabled: boolean) {
    const pair = swapped ?? cache.get(selected.value)
    const ending = pair?.vocalEnding
    if (
      !pair ||
      !ending ||
      !available.value ||
      status.value === 'saving' ||
      endingEnabled.value === enabled
    )
      return
    const token = ++selection
    stop()
    available.value = false
    status.value = 'render'
    try {
      const { context, output } = mix.transitionAudio.output()
      await context.resume()
      if (token !== selection) return
      const next = withEnding(pair, enabled)
      playPair(
        context,
        output,
        next,
        Math.max(
          0,
          Math.min(ending.timing.fade, ending.timing.entry) - (duration - ending.timing.entry)
        )
      )
      adjusted = next
      endingEnabled.value = enabled
    } catch {
      if (token === selection) status.value = 'error'
    } finally {
      if (token === selection) available.value = true
    }
  }
  async function setSwapBeat(beat: number | null) {
    const index = selected.value,
      match = matches.value[index],
      base = cache.get(index)
    if (!clip || !match || !base || !available.value || status.value === 'saving') return
    if (
      beat !== null &&
      (!Number.isInteger(beat) || beat < 0 || beat > lastBackingSwapBeat(beats.value))
    )
      return
    const token = ++selection
    const stale = () => token !== selection
    const previous = swapBeat.value
    stop()
    available.value = false
    status.value = 'render'
    try {
      const { context, output } = mix.transitionAudio.output()
      await context.resume()
      if (stale()) return
      let nextBacking: MashupPair | undefined
      if (beat !== null) {
        loadingAlternate = !alternate
        const extra =
          alternate ?? (await prepareBackingParts(mix, clip, match, bpm, base.parts[1], stale))
        if (stale()) return
        alternate = extra
        nextBacking = swapMashupPair(base, extra, beats.value, beat)
      }
      const next = withEnding(nextBacking ?? base, endingEnabled.value)
      playPair(context, output, next, beats.value[Math.max(0, (beat ?? previous ?? 0) - 2)])
      swapped = nextBacking
      adjusted = next
      swapBeat.value = beat
    } catch {
      if (!stale()) status.value = 'error'
    } finally {
      if (!stale()) {
        loadingAlternate = false
        available.value = true
      }
    }
  }
  async function saveResult(destination: 'transition' | 'append' | 'project' | 'after') {
    const atTransition = destination === 'transition'
    const newProject = destination === 'project'
    if (atTransition && !handoff.value) return
    if (
      atTransition &&
      mix.sampleClips.clips.value.some(
        (c) =>
          c.replacesTrackId &&
          handoff.value!.tracks.includes(c.replacesTrackId) &&
          c.startSec < handoff.value!.start + duration &&
          c.startSec + c.sourceEndSec - c.sourceStartSec > handoff.value!.start
      )
    ) {
      status.value = 'occupied'
      return
    }
    const pair = adjusted ?? cache.get(selected.value)
    if (!pair || !available.value || status.value === 'saving') return
    stop()
    const token = generation
    savingTrack.value = destination === 'after' || newProject
    status.value = 'saving'
    try {
      const match = matches.value[selected.value]
      const candidate = match.title + ' · ' + mix.t('mixtape.libraryFit.bar', { bar: match.bar })
      const names = role.value === 'vocal' ? [candidate, title.value] : [title.value, candidate]
      const labels = names.map(
        (name, i) =>
          name +
          ' · ' +
          mix.t(i === 0 ? 'mixtape.sampleSources.vocal' : 'mixtape.sampleSources.instrumental')
      )
      if (pair.swap && sourceItem)
        labels[1] = mix.t('mixtape.libraryFit.swapLabel', {
          from: mix.resolveTrackTitle(sourceItem.track),
          to: match.title
        })
      if (destination === 'after' && sourceItem && clip) {
        const result = await insertFollowingMashup(
          mix,
          sourceItem,
          clip.sourceStartSec,
          pair,
          match,
          role.value,
          bpm,
          labels,
          record,
          () => token !== generation
        )
        if (result === 'insertedAfter') {
          if (token === generation) close()
          showToast(mix.t('mixtape.libraryFit.insertedAfter'))
        } else if (token === generation) status.value = result
        return
      }
      if (newProject && sourceItem && clip) {
        const index = selected.value
        const version = index + ':' + (pair.swap?.beat ?? 'fixed') + ':' + endingEnabled.value
        const id = projectIds.get(version) ?? crypto.randomUUID()
        projectIds.set(version, id)
        const saved = await newMashupProject(
          mix,
          sourceItem,
          clip.sourceStartSec,
          pair,
          match,
          role.value,
          bpm,
          labels,
          id,
          () => token !== generation
        )
        if (token === generation) status.value = saved ? 'projectCreated' : 'projectFailed'
        return
      }
      const saved = await insertMashup(
        mix,
        pair,
        labels,
        record,
        () => token !== generation,
        atTransition ? handoff.value : undefined
      )
      if (token === generation) {
        available.value = !saved
        status.value = saved ? (atTransition ? 'applied' : 'inserted') : 'error'
        if (saved && atTransition && handoff.value) mix.transitionAudio.seek(reviewStart)
      }
    } catch (error) {
      if (token === generation) {
        console.error('[mixtape] Saving mashup failed', error)
        status.value = newProject ? 'projectFailed' : 'error'
      }
    }
  }
  watch(
    [
      mix.mixtapePlaylistId,
      mix.mixtapeMixMode,
      mix.tracks,
      mixtapeGlobalTempoEnvelope,
      mixtapeGlobalTempoPhaseOffsetSec
    ],
    close,
    { deep: true }
  )
  watch([mix.transportPlaying, mix.outputDialogVisible], (flags) => {
    if (flags.some(Boolean)) close()
  })
  onScopeDispose(() => {
    close()
    window.electron.ipcRenderer.removeListener('mixtape:library-match-progress', onProgress)
  })
  return {
    title,
    handoff,
    review() {
      if (status.value !== 'applied') return
      mix.transitionAudio.seek(reviewStart)
      close()
      mix.handleTransportToggle()
    },
    matches,
    ranking,
    limits,
    scope,
    fixedTarget,
    trackEntry,
    autoAvailable,
    automatic,
    libraryProgress,
    scanPercent,
    scanningEntry,
    entryFailed,
    sourceChoices,
    rowSource,
    sourceIndex,
    setAuto(value: boolean) {
      if (status.value === 'saving' || !autoAvailable.value || automatic.value === value) return
      automatic.value = value
      sourceIndex.value = -1
      void reopen?.()
    },
    chooseSource(index: number) {
      if (
        status.value === 'saving' ||
        !automatic.value ||
        (index !== -1 && sourceChoices.value[index] === undefined) ||
        index === sourceIndex.value
      )
        return
      sourceIndex.value = index
      void reopen?.()
    },
    setRole(next: Role) {
      if (!fixedTarget.value && role.value !== next && status.value !== 'saving')
        void reopen?.(next)
    },
    phraseBars,
    availableBars,
    savingTrack,
    beats,
    swapBeat,
    setSwapBeat,
    endingEnabled,
    setEnding,
    setPhraseBars,
    scoring,
    scoringFailed,
    status,
    selected,
    role,
    fit,
    details,
    barCount,
    available,
    insert: (atTransition = false) => saveResult(atTransition ? 'transition' : 'append'),
    insertAfter: () => saveResult('after'),
    createProject: () => saveResult('project'),
    hearContinuation,
    listen,
    open,
    close
  }
}
