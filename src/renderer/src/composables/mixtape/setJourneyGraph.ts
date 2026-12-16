export type SetJourneyPointInput = {
  id: string
  order: number
  title: string
  bpm: number
  key: string
  energy?: number
  hasAlert?: boolean
  selected?: boolean
  playing?: boolean
}

export type SetJourneyNode = SetJourneyPointInput & {
  x: number
  bpmY: number
  energyY: number | null
}

export type SetJourneyGraphModel = {
  nodes: SetJourneyNode[]
  bpmPolyline: string
  energyPolyline: string
  energyArea: string
  minBpm: number
  maxBpm: number
  avgBpm: number
  minEnergyPct: number
  maxEnergyPct: number
  hasEnergy: boolean
}

export function stepAlertNodeIndex(current: number, count: number, reverse = false): number {
  if (count <= 0) return -1
  if (current < 0 || current >= count) return reverse ? count - 1 : 0
  return (current + (reverse ? -1 : 1) + count) % count
}

export function buildSetJourneyGraph(
  items: readonly SetJourneyPointInput[],
  width = 600,
  height = 54
): SetJourneyGraphModel | null {
  if (items.length < 2) return null
  const padX = 14
  const padTop = 9
  const padBottom = 9
  const usableW = Math.max(1, width - padX * 2)
  const usableH = Math.max(1, height - padTop - padBottom)

  const validBpms = items.map((i) => i.bpm).filter((b) => Number.isFinite(b) && b > 0)
  const minBpm = validBpms.length ? Math.min(...validBpms) : 120
  const maxBpm = validBpms.length ? Math.max(...validBpms) : 120
  const avgBpm = validBpms.length
    ? validBpms.reduce((sum, b) => sum + b, 0) / validBpms.length
    : 120
  const bpmSpan = Math.max(4, maxBpm - minBpm)
  const bpmFloor = minBpm - (bpmSpan - (maxBpm - minBpm)) / 2

  const energies = items
    .map((i) => i.energy)
    .filter((e): e is number => typeof e === 'number' && Number.isFinite(e) && e >= 0)
  const hasEnergy = energies.length >= 2
  const minEnergy = hasEnergy ? Math.min(...energies) : 0
  const maxEnergy = hasEnergy ? Math.max(...energies) : 1
  const energySpan = Math.max(0.15, maxEnergy - minEnergy)

  const nodes: SetJourneyNode[] = items.map((item, idx) => {
    const t = items.length === 1 ? 0.5 : idx / (items.length - 1)
    const x = Number((padX + t * usableW).toFixed(1))
    const safeBpm = Number.isFinite(item.bpm) && item.bpm > 0 ? item.bpm : minBpm
    const bpmNorm = Math.min(1, Math.max(0, (safeBpm - bpmFloor) / bpmSpan))
    const bpmY = Number((padTop + (1 - bpmNorm) * usableH).toFixed(1))
    let energyY: number | null = null
    if (hasEnergy && typeof item.energy === 'number' && Number.isFinite(item.energy)) {
      const eNorm = Math.min(1, Math.max(0, (item.energy - minEnergy) / energySpan))
      energyY = Number((padTop + (1 - eNorm) * usableH).toFixed(1))
    }
    return { ...item, x, bpmY, energyY }
  })

  const bpmPolyline = nodes.map((n) => `${n.x},${n.bpmY}`).join(' ')
  const energyNodes = nodes.filter(
    (n): n is SetJourneyNode & { energyY: number } => n.energyY !== null
  )
  const energyPolyline = energyNodes.map((n) => `${n.x},${n.energyY}`).join(' ')
  const baselineY = Number((height - 2).toFixed(1))
  const energyArea =
    energyNodes.length >= 2
      ? `${energyNodes[0].x},${baselineY} ${energyPolyline} ${energyNodes[energyNodes.length - 1].x},${baselineY}`
      : ''

  return {
    nodes,
    bpmPolyline,
    energyPolyline,
    energyArea,
    minBpm: Number(minBpm.toFixed(1)),
    maxBpm: Number(maxBpm.toFixed(1)),
    avgBpm: Number(avgBpm.toFixed(1)),
    minEnergyPct: hasEnergy ? Math.round(minEnergy * 100) : 0,
    maxEnergyPct: hasEnergy ? Math.round(maxEnergy * 100) : 0,
    hasEnergy
  }
}
