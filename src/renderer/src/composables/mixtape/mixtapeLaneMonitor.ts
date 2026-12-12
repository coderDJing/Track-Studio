import { ref, shallowReactive } from 'vue'
import {
  createMonitorStrip,
  flatEq,
  monitorBands,
  type MonitorBand,
  type MonitorEq
} from './laneMonitorEq'
import { FIRST_STUDIO_SAMPLE_MONITOR_LANE } from './mixtapeStudioWindow'

export function createLaneMonitor(studio = false) {
  const solo = ref<number | null>(null)
  const trackSolo = ref<{ id: string; dry: boolean } | null>(null)
  const muted = ref(new Set<number>())
  const mutedTracks = ref(new Set<string>())
  let routes: ReadonlyMap<string, number> = new Map()
  const eq = shallowReactive(new Map<number, MonitorEq>())
  const buses = new Map<string, { gain: GainNode; master: AudioNode; lane: number }>()
  const strips = new Map<AudioNode, Map<number, ReturnType<typeof createMonitorStrip>>>()
  const settings = (lane: number) => eq.get(lane) ?? flatEq
  function strip(ctx: BaseAudioContext, master: AudioNode, lane: number) {
    let group = strips.get(master)
    if (!group) {
      group = new Map()
      strips.set(master, group)
    }
    let value = group.get(lane)
    if (!value) {
      value = createMonitorStrip(ctx, master, settings(lane), eq.size > 0)
      group.set(lane, value)
    }
    return value.input
  }
  function updateEq() {
    for (const group of strips.values())
      for (const [lane, value] of group) value.update(settings(lane), eq.size > 0)
  }
  function setEq(lane: number, band: MonitorBand, knob: number) {
    if (!Number.isFinite(knob)) return
    const value = Math.max(0, Math.min(1, knob))
    const old = settings(lane)
    if (old[band] === value) return
    const next = { ...old, [band]: value }
    if (monitorBands.every((b) => next[b] === 0.5)) eq.delete(lane)
    else eq.set(lane, next)
    updateEq()
  }
  function resetEq(lane: number) {
    if (eq.delete(lane)) updateEq()
  }
  const isLaneAudible = (lane: number | undefined) => {
    if (studio && lane !== undefined && muted.value.has(lane)) return false
    if (solo.value !== null) return lane === solo.value
    return lane === undefined || !muted.value.has(lane)
  }
  function isSampleMuted(id: string) {
    const lane = routes.get(id)
    return (
      studio &&
      lane !== undefined &&
      lane >= FIRST_STUDIO_SAMPLE_MONITOR_LANE &&
      muted.value.has(lane)
    )
  }
  const level = (id: string) =>
    Number(
      trackSolo.value
        ? trackSolo.value.id === id
        : !mutedTracks.value.has(id) && isLaneAudible(routes.get(id))
    )
  function update() {
    for (const [id, bus] of buses)
      bus.gain.gain.setTargetAtTime(level(id), bus.gain.context.currentTime, 0.004)
  }
  function select(lane: number | null) {
    trackSolo.value = null
    solo.value = lane
    update()
  }
  function output(id: string, ctx: BaseAudioContext, master: AudioNode) {
    const existing = buses.get(id)
    if (existing?.master === master && existing.gain.context === ctx) return existing.gain
    existing?.gain.disconnect()
    const gain = ctx.createGain()
    const lane = routes.get(id) ?? -1
    gain.gain.value = level(id)
    gain.connect(strip(ctx, master, lane))
    buses.set(id, { gain, master, lane })
    return gain
  }
  function disconnect() {
    for (const bus of buses.values()) bus.gain.disconnect()
    for (const group of strips.values()) for (const value of group.values()) value.disconnect()
    strips.clear()
    buses.clear()
  }
  return {
    isLaneAudible,
    isSampleMuted,
    settings,
    setEq,
    resetEq,
    solo,
    trackSolo,
    mutedTracks,
    toggleTrackMute(id: string) {
      if (mutedTracks.value.has(id)) mutedTracks.value.delete(id)
      else mutedTracks.value.add(id)
      update()
    },
    selectTrack(id: string | null, dry = false) {
      solo.value = null
      trackSolo.value = id ? { id, dry } : null
      update()
    },
    muted,
    toggleMute(lane: number) {
      trackSolo.value = null
      if (solo.value === lane) solo.value = null
      if (muted.value.has(lane)) muted.value.delete(lane)
      else muted.value.add(lane)
      update()
    },
    setSampleMutes(lanes: number[]) {
      const next = new Set(
        [...muted.value].filter((lane) => lane < FIRST_STUDIO_SAMPLE_MONITOR_LANE)
      )
      for (const lane of lanes) next.add(FIRST_STUDIO_SAMPLE_MONITOR_LANE + lane)
      muted.value = next
      update()
    },
    reset(keepEqLanes = 0) {
      for (const lane of eq.keys()) if (lane >= keepEqLanes) eq.delete(lane)
      updateEq()
      muted.value.clear()
      mutedTracks.value.clear()
      select(null)
    },
    select,
    output,
    disconnect,
    setRoutes(next: ReadonlyMap<string, number>) {
      routes = next
      for (const id of mutedTracks.value) if (!routes.has(id)) mutedTracks.value.delete(id)
      if (trackSolo.value && !next.has(trackSolo.value.id)) trackSolo.value = null
      for (const [id, bus] of buses) {
        const lane = routes.get(id) ?? -1
        if (lane === bus.lane) continue
        bus.gain.disconnect()
        bus.lane = lane
        bus.gain.connect(strip(bus.gain.context, bus.master, lane))
      }
      update()
    }
  }
}
