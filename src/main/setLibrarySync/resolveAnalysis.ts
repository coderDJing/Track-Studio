import { createHash } from 'node:crypto'
import fs from 'fs-extra'
import {
  stableSetJson,
  sameSetValue,
  type SetSyncAsset,
  type SetSyncSnapshot,
  type SetSyncConflict,
  type SetSyncResolution
} from '../../shared/setLibrarySync'
import { analysisBaseline, mergeSetAnalysis, readAnalysis } from './analysisMerge'
import { readSetAnalysisBases } from './state'
import { getSetAsset } from './apply'
import { writeMergedSetAnalysis } from './downloadCache'
import type { SetLocalScan } from './scan'

type Merge = { snapshot: SetSyncSnapshot; conflicts: SetSyncConflict[] }

export async function resolveSetAnalysis(
  merged: Merge,
  base: SetSyncSnapshot,
  scan: SetLocalScan,
  cloud: SetSyncSnapshot,
  key: string,
  signal: AbortSignal,
  assertContext: () => void,
  register: (asset: SetSyncAsset, file: string) => void,
  choice: (id: string, field: string) => SetSyncResolution
) {
  const pending = new Map<string, { local: SetSyncAsset; base: SetSyncAsset }>()
  if (!merged.snapshot.items.length) return pending
  const indexed = (s: SetSyncSnapshot) => new Map(s.items.map((i) => [i.id, i]))
  const previous = indexed(base),
    local = indexed(scan.snapshot),
    remote = indexed(cloud),
    target = indexed(merged.snapshot)
  const disputed = new Set(merged.conflicts.filter((c) => c.field === 'analysis').map((c) => c.id))
  const changedAnalysis = merged.snapshot.items.filter((item) => {
    const before = previous.get(item.id)
    return (
      !disputed.has(item.id) &&
      before?.audio.sha256 === item.audio.sha256 &&
      before.analysis.sha256 !== item.analysis.sha256
    )
  })
  if (!disputed.size && !changedAnalysis.length) return pending
  const stored = readSetAnalysisBases(key)
  const differences: SetSyncConflict[] = []
  const parsed = new Map<string, Record<string, unknown>>()
  const load = async (asset: SetSyncAsset) => {
    const cached = parsed.get(asset.sha256)
    if (cached) return cached
    const file = await getSetAsset(asset, scan.directory, scan.files, key, signal, assertContext)
    const data = readAnalysis(await fs.readFile(file), asset)
    parsed.set(asset.sha256, data)
    return data
  }
  const materialize = async (data: Record<string, unknown>, cloudSha: string | undefined) => {
    const bytes = Buffer.from(stableSetJson(data))
    const asset = { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
    if (!scan.files.has(asset.sha256) && asset.sha256 !== cloudSha) {
      const file = await writeMergedSetAnalysis(scan.directory, asset.sha256, bytes)
      register(asset, file)
    }
    return asset
  }
  for (const item of changedAnalysis) {
    const baseline = stored[previous.get(item.id)!.analysis.sha256]
    if (!baseline) continue
    const data = await load(item.analysis)
    const inherited: Record<string, unknown> = {}
    if (data.hotCues == null && baseline.hotCues !== undefined) inherited.hotCues = baseline.hotCues
    if (data.memoryCues == null && baseline.memoryCues !== undefined)
      inherited.memoryCues = baseline.memoryCues
    if (Object.keys(inherited).length)
      item.analysis = await materialize(
        { ...data, ...inherited },
        remote.get(item.id)?.analysis.sha256
      )
  }
  for (const conflict of merged.conflicts) {
    const { id, name } = conflict
    const before = previous.get(id),
      ours = local.get(id),
      theirs = remote.get(id),
      item = target.get(id)
    if (
      conflict.field !== 'analysis' ||
      !before ||
      !ours ||
      !theirs ||
      !item ||
      !sameSetValue(before.audio, ours.audio) ||
      !sameSetValue(ours.audio, theirs.audio)
    ) {
      differences.push(conflict)
      continue
    }
    let baseline = stored[before.analysis.sha256]
    if (!baseline) {
      // Upgrade from a v1 client. A collected historical blob cannot prove which side edited a pad.
      try {
        baseline = analysisBaseline(await load(before.analysis))
      } catch (error) {
        if (!(
          error &&
          typeof error === 'object' &&
          'statusCode' in error &&
          error.statusCode === 404
        ))
          throw error
        differences.push(conflict)
        continue
      }
    }
    const result = mergeSetAnalysis(
      baseline,
      await load(ours.analysis),
      await load(theirs.analysis),
      (field) => choice(id, field)
    )
    for (const diff of result.conflicts) differences.push({ ...diff, id, name })
    if (result.conflicts.length) pending.set(id, { local: ours.analysis, base: before.analysis })
    item.analysis = await materialize(result.data, theirs.analysis.sha256)
  }
  merged.conflicts = differences
  return pending
}
