import type {
  Catalog,
  CatalogSource,
  ResolvedTrack
} from '../../../../shared/usbCompatibilityCatalog'
import { projectCatalog } from './playlists'
import { readLibraries } from './read'
import { deepRead } from './resolve'

export { probeHotCueSlots } from './slots'

export async function inspectCatalog(source: CatalogSource, signal: AbortSignal): Promise<Catalog> {
  const disk = await readLibraries(source.rootPath, signal)
  const catalog = await projectCatalog(disk.data, source, disk.errors, disk.revision, signal)
  await disk.verify()
  return catalog
}

export async function resolveCatalogTracks(
  source: CatalogSource,
  catalog: Catalog,
  ids: string[],
  signal: AbortSignal
): Promise<ResolvedTrack[]> {
  signal.throwIfAborted()
  const wanted = new Set(ids)
  if (!ids.length || wanted.size !== ids.length) throw new Error('请选择有效曲目')
  const disk = await readLibraries(source.rootPath, signal, wanted)
  const fresh = await projectCatalog(disk.data, source, disk.errors, disk.revision, signal)
  if (catalog.revision !== fresh.revision || catalog.libraries.join() !== fresh.libraries.join())
    throw new Error('设备曲库已变化，请重新检查')
  const original = new Set(catalog.tracks.map((row) => row.id))
  const available = new Map(fresh.tracks.map((row) => [row.id, row]))
  const selected = ids.map((id) => {
    const row = available.get(id)
    if (!row || !original.has(id)) throw new Error('选中的曲目不属于本次检查')
    return row
  })
  const result = await deepRead(source, disk.data, selected, signal)
  await disk.verify()
  return result
}
