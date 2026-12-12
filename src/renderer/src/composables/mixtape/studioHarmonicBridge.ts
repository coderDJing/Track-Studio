import { isHarmonicMixCompatible, normalizeCamelotKey } from '@shared/keyDisplay'
import { arrangementKey } from '@shared/mixtapeTrackPitch'

export type BridgeSong = {
  id: string
  key: string
  bpm?: number
  linked?: boolean
  missing?: boolean
}
export function keyRelation(a: string, b: string) {
  const first = normalizeCamelotKey(a),
    second = normalizeCamelotKey(b)
  if (!first || !second) return
  return first === second
    ? 'same'
    : isHarmonicMixCompatible(first, second)
      ? 'compatible'
      : 'distant'
}
export function compatibleKeys(key: string) {
  const id = normalizeCamelotKey(key)
  if (!id) return []
  const n = parseInt(id),
    letter = id.slice(-1)
  return [id, n + (letter === 'A' ? 'B' : 'A'), ((n + 10) % 12) + 1 + letter, (n % 12) + 1 + letter]
}
export function pitchMatches(source: Parameters<typeof arrangementKey>[0], neighbor: string) {
  const current = source.pitchSemitones ?? 0
  return [...new Set([-2, -1, 0, 1, 2, current])]
    .sort((a, b) => a - b)
    .map((shift) => {
      const key = arrangementKey({ ...source, pitchSemitones: shift })
      return { shift, key, match: keyRelation(key, neighbor), selected: current === shift }
    })
}
export function bridgeOrder(
  songs: readonly BridgeSong[],
  a: string,
  b: string,
  via: readonly string[]
) {
  const index = songs.findIndex((s) => s.id === a)
  const selected = new Set(via)
  if (
    index < 0 ||
    songs[index + 1]?.id !== b ||
    songs[index].linked ||
    songs[index + 1].linked ||
    !selected.size ||
    selected.size !== via.length ||
    selected.has(a) ||
    selected.has(b)
  )
    return
  const middle = songs.filter((s) => selected.has(s.id))
  if (middle.length !== via.length || middle.some((s) => s.linked || s.missing)) return
  const ids = songs.filter((s) => !selected.has(s.id)).map((s) => s.id)
  ids.splice(ids.indexOf(b), 0, ...via)
  return ids
}
const tempoCost = (a: BridgeSong, b: BridgeSong) =>
  a.bpm && b.bpm && a.bpm > 0 && b.bpm > 0 ? Math.abs(Math.log2(a.bpm / b.bpm)) : 1

// A shortest path cannot visit a key twice. Search the 24 Camelot keys first,
// then choose the smoothest tempo paths among real songs for those keys.
export function harmonicBridges(songs: readonly BridgeSong[], a: string, b: string) {
  const i = songs.findIndex((s) => s.id === a)
  const start = songs[i],
    end = songs[i + 1]
  if (
    !start ||
    !end ||
    end.id !== b ||
    start.linked ||
    end.linked ||
    start.missing ||
    end.missing ||
    keyRelation(start.key, end.key) !== 'distant'
  )
    return []
  const bank = new Map<string, BridgeSong[]>()
  for (const song of songs) {
    const key = normalizeCamelotKey(song.key)
    if (!key || song.id === a || song.id === b || song.missing || song.linked) continue
    const list = bank.get(key) ?? []
    list.push(song)
    bank.set(key, list)
  }
  const from = normalizeCamelotKey(start.key),
    to = normalizeCamelotKey(end.key)
  const distance = new Map([[to, 0]])
  const queue = [to]
  for (const key of queue) {
    for (const next of compatibleKeys(key)) {
      if (distance.has(next) || (!bank.has(next) && next !== from)) continue
      distance.set(next, distance.get(key)! + 1)
      queue.push(next)
    }
  }
  const steps = distance.get(from)
  if (!steps) return []
  type Route = { via: BridgeSong[]; cost: number; last: BridgeSong }
  let frontier: Route[] = [{ via: [], cost: 0, last: start }]
  for (let step = steps - 1; step > 0; step--) {
    const next: Route[] = []
    for (const route of frontier) {
      for (const key of compatibleKeys(route.last.key)) {
        if (distance.get(key) !== step) continue
        for (const candidate of bank.get(key) ?? []) {
          next.push({
            via: [...route.via, candidate],
            cost: route.cost + tempoCost(route.last, candidate),
            last: candidate
          })
        }
      }
    }
    const estimate = (r: Route) => r.cost + tempoCost(r.last, end)
    frontier = next.sort((a, b) => estimate(a) - estimate(b)).slice(0, 12)
  }
  return frontier.slice(0, 3).map((route) => route.via)
}
