import type { CuratedLibrarySyncSnapshot } from '../../shared/curatedLibrarySync'
import { hasHiddenLibraryPathSegment } from '../../shared/libraryNodeName'

// 旧客户端可能已经上传了隐藏项。只在完整快照上判断，增量包里可能没有父节点。
// 保留原快照供下次合并，父文件夹改名时其子项不一定会重新下发。
export function hiddenCuratedIds(
  snapshot: CuratedLibrarySyncSnapshot,
  localHiddenFileIds?: ReadonlySet<string>
) {
  const nodes = new Set<string>()
  const files = new Set<string>()
  for (const node of snapshot.nodes) {
    if (hasHiddenLibraryPathSegment(node.name)) nodes.add(node.uuid)
  }
  if (nodes.size > 0) {
    const children = new Map<string, string[]>()
    for (const node of snapshot.nodes) {
      const parent = node.parentUuid.toLowerCase()
      const siblings = children.get(parent)
      if (siblings) siblings.push(node.uuid)
      else children.set(parent, [node.uuid])
    }
    // Set 遍历会访问本轮新增的子节点，无需假设云端按父子顺序返回。
    for (const uuid of nodes) {
      for (const child of children.get(uuid.toLowerCase()) || []) nodes.add(child)
    }
  }
  const hiddenParents = new Set([...nodes].map((uuid) => uuid.toLowerCase()))
  for (const file of snapshot.files) {
    // 旧扫描可能把 .cache/song.mp3 归到上层歌单，云端只留下 song.mp3。
    if (
      localHiddenFileIds?.has(file.fileId) ||
      hasHiddenLibraryPathSegment(file.fileName) ||
      (hiddenParents.size > 0 && hiddenParents.has(file.parentUuid.toLowerCase()))
    ) {
      files.add(file.fileId)
    }
  }
  return { nodes, files }
}

export function visibleCuratedSnapshot(
  snapshot: CuratedLibrarySyncSnapshot,
  localHiddenFileIds: ReadonlySet<string>
) {
  const hidden = hiddenCuratedIds(snapshot, localHiddenFileIds)
  if (!hidden.nodes.size && !hidden.files.size) return snapshot
  return {
    ...snapshot,
    nodes: snapshot.nodes.filter((node) => !hidden.nodes.has(node.uuid)),
    files: snapshot.files.filter((file) => !hidden.files.has(file.fileId))
  }
}
