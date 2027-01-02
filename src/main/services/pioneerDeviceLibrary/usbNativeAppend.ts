import {
  catalogDigest,
  catalogIndex,
  numberField as n,
  textField as s,
  validateCatalog,
  type UsbCatalog
} from './usbCatalog'
import { synchronizedCatalogs } from './usbReconcile'
import { catalogTree, same } from './usbSyncTree'

// A native playlist export updates the two live catalogs, but can leave the
// companion snapshot at the previous generation. Only accept a strict extension
// of that snapshot. Never use matching counts as proof of common ownership.
export function verifiedNativeAppend(device: UsbCatalog, one: UsbCatalog, base: UsbCatalog) {
  if (
    !base.content.length ||
    one.content.length <= base.content.length ||
    one.content.length !== device.content.length ||
    one.playlist.length <= base.playlist.length
  )
    return false

  validateCatalog(one)
  validateCatalog(base)
  const oldTracks = catalogIndex(base.content, 'content_id')
  const oldLists = catalogIndex(base.playlist, 'playlist_id')
  const prior = catalogTree(base)
  const next = catalogTree(one)
  const retained = next.filter((node) => oldLists.has(node.id))
  // Inserting the new list at the top shifts its siblings without reordering them.
  if (
    !same(
      prior.map((node) => node.id),
      retained.map((node) => node.id)
    )
  )
    return false
  const members = new Set(
    next.filter((node) => !oldLists.has(node.id)).flatMap((node) => node.members)
  )
  const additions = new Set<number>()
  const owners = new Set<string>()
  const resources = new Set<string>()
  for (const row of [
    ...base.content,
    ...one.content.filter((r) => !oldTracks.has(n(r, 'content_id')))
  ]) {
    const id = n(row, 'content_id')
    const db = n(row, 'masterDbId')
    const master = n(row, 'masterContentId')
    const owner = db + '/' + master
    const audio = s(row, 'path').toLowerCase()
    const analysis = s(row, 'analysisDataFilePath').toLowerCase()
    if (!oldTracks.has(id)) {
      if (
        !members.has(id) ||
        db <= 0 ||
        master <= 0 ||
        owners.has(owner) ||
        !audio ||
        !analysis ||
        resources.has(audio) ||
        resources.has(analysis)
      )
        return false
      additions.add(id)
    }
    owners.add(owner)
    resources.add(audio)
    resources.add(analysis)
  }
  // Compare the old rows in their original ID space, including all metadata,
  // cues and playlist members. No reassignments, removals or field edits.
  const kept: UsbCatalog = {
    ...one,
    property: one.property.map((r) => ({
      ...r,
      deviceName: base.property[0].deviceName,
      numberOfContents: base.content.length
    })),
    content: one.content.filter((r) => oldTracks.has(n(r, 'content_id'))),
    cue: one.cue.filter((r) => !additions.has(n(r, 'content_id'))),
    playlist: one.playlist
      .filter((r) => oldLists.has(n(r, 'playlist_id')))
      .map((r) => ({
        ...r,
        sequenceNo: oldLists.get(n(r, 'playlist_id'))!.sequenceNo
      })),
    playlist_content: one.playlist_content.filter((r) => oldLists.has(n(r, 'playlist_id')))
  }
  for (const table of ['artist', 'album', 'genre', 'label', 'key', 'image']) {
    const field = table + '_id'
    const ids = catalogIndex(base[table], field)
    kept[table] = one[table].filter((r) => ids.has(n(r, field)))
  }
  return catalogDigest(kept) === catalogDigest(base) && synchronizedCatalogs(device, one)
}
