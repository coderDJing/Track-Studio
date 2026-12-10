import {
  SET_SYNC_ROOT,
  type SetSyncConflict,
  type SetSyncConflictPreview,
  type SetSyncConflictSide,
  type SetSyncConflictValue,
  type SetSyncSnapshot
} from '../../shared/setLibrarySync'

function createSidePreview(snapshot: SetSyncSnapshot, previousIds: Set<string>) {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]))
  const items = new Map(snapshot.items.map((item) => [item.id, item]))
  const locations = new Map([[SET_SYNC_ROOT, '']])
  const locationFor = (id: string): string => {
    const cached = locations.get(id)
    if (cached !== undefined) return cached
    const names: string[] = []
    let node = nodes.get(id)
    while (node) {
      names.push(node.name)
      node = nodes.get(node.parentId)
    }
    const location = names.reverse().join(' / ')
    locations.set(id, location)
    return location
  }

  return ({ id, field }: SetSyncConflict, raw: unknown): SetSyncConflictSide => {
    const node = nodes.get(id)
    const item = items.get(id)
    const location = locationFor(node?.parentId ?? item?.playlistId ?? SET_SYNC_ROOT)
    if (!node && !item) {
      return { location, value: { kind: previousIds.has(id) ? 'removed' : 'absent' } }
    }
    let value: SetSyncConflictValue = { kind: 'empty' }
    if (field === 'entity' || field === 'children') {
      const name = node?.name ?? item?.fileName
      if (name !== undefined) value = { kind: 'text', text: name }
    } else if ((field === 'parentId' || field === 'playlistId') && typeof raw === 'string') {
      const text = locationFor(raw)
      value = text ? { kind: 'text', text } : { kind: 'root' }
      return { location: '', value }
    } else if (field === 'type' && (raw === 'dir' || raw === 'setList')) {
      value = { kind: raw === 'dir' ? 'folder' : 'playlist' }
    } else if (field.startsWith('hotCue.')) {
      if (!raw) value = { kind: 'empty' }
      else if (typeof raw === 'object' && 'sec' in raw) {
        const cue = raw as Record<string, unknown>
        const end =
          cue.isLoop && typeof cue.loopEndSec === 'number' ? ' – ' + cue.loopEndSec + ' s' : ''
        value = {
          kind: 'text',
          text: [cue.sec + ' s' + end, cue.label, cue.comment, cue.colorName || cue.color]
            .filter(Boolean)
            .join(' · ')
        }
      }
    } else if (field === 'memoryCues' && Array.isArray(raw)) {
      value = { kind: 'text', text: raw.map((c) => c.sec + ' s').join(', ') || '—' }
    } else if (field === 'blockId') {
      if (typeof raw === 'string' && raw) {
        const members = snapshot.items
          .filter((entry) => entry.playlistId === item?.playlistId && entry.blockId === raw)
          .sort(
            (a, b) => a.order - b.order || a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id)
          )
          .map((entry) => entry.fileName)
        value = { kind: 'text', text: members.length >= 2 ? members.join(' → ') : raw }
      }
    } else if (typeof raw === 'string') {
      value = { kind: 'text', text: raw }
    } else if (typeof raw === 'number') {
      value = { kind: field === 'createdAtMs' ? 'date' : 'number', value: raw }
    } else if (item && (field === 'audio' || field === 'analysis' || field === 'waveform')) {
      const asset = item[field]
      if (asset) value = { kind: 'asset', size: asset.size, fingerprint: asset.sha256.slice(0, 8) }
    }
    return { location, value }
  }
}

export function previewSetConflicts(
  conflicts: SetSyncConflict[],
  base: SetSyncSnapshot,
  local: SetSyncSnapshot,
  cloud: SetSyncSnapshot
): SetSyncConflictPreview[] {
  const previousIds = new Set([...base.nodes, ...base.items].map(({ id }) => id))
  const localPreview = createSidePreview(local, previousIds)
  const cloudPreview = createSidePreview(cloud, previousIds)
  return conflicts.map((conflict) => ({
    id: conflict.id,
    name: conflict.name,
    field: conflict.field,
    local: localPreview(conflict, conflict.local),
    cloud: cloudPreview(conflict, conflict.cloud)
  }))
}
