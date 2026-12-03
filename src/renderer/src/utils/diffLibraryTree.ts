import { IDir } from '../../../types/globals'
import type { FileSystemOperation } from '@shared/fileSystemOperation'

export type { FileSystemOperation }

// Empty names are inline creation drafts. They can be present in either UI snapshot.
const namedChildren = (node: IDir) => node.children?.filter((child) => child.dirName !== '') ?? []

export function calculateFileSystemOperations(oldTree: IDir, newTree: IDir): FileSystemOperation[] {
  const operations: FileSystemOperation[] = []
  const deletedPaths = new Set<string>() // 跟踪已删除的路径
  const processedForMove = new Set<string>()

  function isInTrash(path: string): boolean {
    return path === 'library/RecycleBin' || path.startsWith('library/RecycleBin/')
  }

  function indexTree(root: IDir) {
    const index = new Map<string, { node: IDir; path: string; parentUuid?: string }>()
    function visit(node: IDir, path: string, parentUuid?: string) {
      index.set(node.uuid, { node, path, parentUuid })
      for (const child of namedChildren(node)) visit(child, path + '/' + child.dirName, node.uuid)
    }
    visit(root, root.dirName)
    return index
  }

  const before = indexTree(oldTree)
  const after = indexTree(newTree)
  const movedNodes = new Map<
    string,
    { oldPath: string; newPath: string; node: IDir; oldNode: IDir }
  >()
  for (const [uuid, from] of before) {
    const to = after.get(uuid)
    if (to && from.parentUuid !== to.parentUuid) {
      movedNodes.set(uuid, {
        oldPath: from.path,
        newPath: to.path,
        node: to.node,
        oldNode: from.node
      })
    }
  }

  // 递归处理目录树
  function processTree(
    oldNode: IDir | undefined,
    newNode: IDir | undefined,
    parentPath: string = ''
  ) {
    // 构建完整路径
    const getFullPath = (node: IDir) => {
      return parentPath ? `${parentPath}/${node.dirName}` : node.dirName
    }

    if (!oldNode && newNode) {
      // 新增节点 - 只需要创建文件夹，order会在 SQLite 中设置
      const newPath = getFullPath(newNode)

      // 检查是否是移动的节点
      if (movedNodes.has(newNode.uuid)) {
        // 这是一个移动操作，不要创建
        const moveInfo = movedNodes.get(newNode.uuid)!

        // 如果这个节点还没有被处理为移动操作
        if (!processedForMove.has(newNode.uuid)) {
          operations.push({
            type: 'move',
            path: moveInfo.oldPath,
            newPath: moveInfo.newPath,
            uuid: newNode.uuid,
            nodeType: newNode.type,
            order: newNode.order
          })
          processedForMove.add(newNode.uuid)
        }

        // 目录移动本身会携带整个子树。对照旧节点，只为独立变化生成子操作。
        processTree(moveInfo.oldNode, newNode, parentPath)
        return
      }

      operations.push({
        type: 'create',
        path: newPath,
        order: newNode.order,
        uuid: newNode.uuid,
        nodeType: newNode.type
      })

      // 递归处理子节点
      if (newNode.children) {
        const nextParentPath = newPath
        namedChildren(newNode).forEach((child) => {
          processTree(undefined, child, nextParentPath)
        })
      }
    } else if (oldNode && !newNode) {
      // 删除节点 - 检查父路径是否已被删除
      const oldPath = before.get(oldNode.uuid)!.path

      // 如果这个节点已经被处理为移动操作，跳过删除
      if (processedForMove.has(oldNode.uuid)) {
        return
      }

      // 检查是否有父路径已被标记为删除
      const isParentDeleted = Array.from(deletedPaths).some(
        (path) => oldPath.startsWith(path + '/') || oldPath === path
      )

      // 检查节点是否被移动而不是删除
      if (movedNodes.has(oldNode.uuid)) {
        const moveInfo = movedNodes.get(oldNode.uuid)!

        // 如果这个节点还没有被处理为移动操作
        if (!processedForMove.has(oldNode.uuid)) {
          operations.push({
            type: 'move',
            path: moveInfo.oldPath,
            newPath: moveInfo.newPath,
            uuid: oldNode.uuid,
            nodeType: oldNode.type,
            order: moveInfo.node.order
          })
          processedForMove.add(oldNode.uuid)
        }

        return
      }

      if (!isParentDeleted) {
        operations.push({
          type: isInTrash(oldPath) ? 'permanentlyDelete' : 'delete',
          path: oldPath,
          uuid: oldNode.uuid,
          nodeType: oldNode.type
        })
        deletedPaths.add(oldPath) // 标记此路径已被删除
      }

      // 不再递归处理子节点，因为父节点删除会自动删除所有子节点
    } else if (oldNode && newNode) {
      // 节点存在，检查是否需要重命名或移动
      const oldPath = getFullPath(oldNode)
      const newPath = getFullPath(newNode)

      if (!processedForMove.has(oldNode.uuid) && oldNode.dirName !== newNode.dirName) {
        operations.push({
          type: 'rename',
          path: oldPath,
          newPath,
          newName: newNode.dirName,
          uuid: newNode.uuid,
          nodeType: newNode.type
        })
      }

      // 检查order是否发生变化 - 这是唯一需要更新 SQLite 顺序的情况
      if (!processedForMove.has(oldNode.uuid) && oldNode.order !== newNode.order) {
        operations.push({
          type: 'reorder',
          path: newPath,
          order: newNode.order,
          oldOrder: oldNode.order,
          uuid: newNode.uuid,
          nodeType: newNode.type
        })
      }

      // 处理子节点
      if (oldNode.children || newNode.children) {
        const oldChildren = namedChildren(oldNode)
        const newChildren = namedChildren(newNode)

        // 创建子节点映射
        const oldMap = new Map(oldChildren.map((child) => [child.uuid, child]))
        const newMap = new Map(newChildren.map((child) => [child.uuid, child]))

        newChildren.forEach((newChild) => {
          if (!oldMap.has(newChild.uuid)) {
            processTree(undefined, newChild, newPath)
          }
        })

        // 处理删除的子节点
        oldChildren.forEach((oldChild) => {
          if (!newMap.has(oldChild.uuid)) {
            processTree(oldChild, undefined, oldPath)
          }
        })

        // 处理保留的子节点
        oldChildren.forEach((oldChild) => {
          const newChild = newMap.get(oldChild.uuid)
          if (newChild) {
            processTree(oldChild, newChild, newPath)
          }
        })
      }
    }
  }

  processTree(oldTree, newTree)

  // 按照操作类型和路径深度排序
  operations.sort((a, b) => {
    // 如果两个操作都是删除相关操作，按路径深度排序（更深的路径先删除）
    if (
      (a.type === 'delete' || a.type === 'permanentlyDelete') &&
      (b.type === 'delete' || b.type === 'permanentlyDelete')
    ) {
      const aDepth = a.path.split('/').length
      const bDepth = b.path.split('/').length
      return bDepth - aDepth // 深度大的排在前面
    }

    // 首先执行删除相关操作
    if (
      (a.type === 'delete' || a.type === 'permanentlyDelete') &&
      !(b.type === 'delete' || b.type === 'permanentlyDelete')
    )
      return -1
    if (
      !(a.type === 'delete' || a.type === 'permanentlyDelete') &&
      (b.type === 'delete' || b.type === 'permanentlyDelete')
    )
      return 1

    // 然后执行重命名操作
    if (a.type === 'rename' && b.type !== 'rename') return -1
    if (a.type !== 'rename' && b.type === 'rename') return 1

    // 再执行移动操作
    if (a.type === 'move' && b.type !== 'move') return -1
    if (a.type !== 'move' && b.type === 'move') return 1

    // 最后执行创建和重排序操作
    if (a.type === 'create' && b.type !== 'create') return -1
    if (a.type !== 'create' && b.type === 'create') return 1

    // 对于相同类型的操作，按照order排序
    if (a.order !== undefined && b.order !== undefined) {
      return a.order - b.order
    }

    return 0
  })

  // 拖入新建目录时，目标的每一级父目录都要先落盘。order 只表示同级显示顺序。
  const placements = new Map(
    operations
      .filter((item) => item.type === 'create' || item.type === 'move')
      .map((item) => [item.uuid, item] as const)
  )
  const deletes = new Set(
    operations
      .filter((item) => item.type === 'delete' || item.type === 'permanentlyDelete')
      .map((item) => item.uuid)
  )
  const movesBeforeDelete = new Map<string, FileSystemOperation[]>()
  for (const item of placements.values()) {
    if (item.type !== 'move') continue
    let parent = before.get(item.uuid)?.parentUuid
    while (parent) {
      if (deletes.has(parent)) {
        const moves = movesBeforeDelete.get(parent) ?? []
        moves.push(item)
        movesBeforeDelete.set(parent, moves)
      }
      parent = before.get(parent)?.parentUuid
    }
  }
  const placed = new Set<string>()
  function currentPath(uuid: string): string {
    const entry = (placed.has(uuid) ? after : before).get(uuid)!
    return entry.parentUuid
      ? currentPath(entry.parentUuid) + '/' + entry.node.dirName
      : entry.node.dirName
  }
  const ordered: FileSystemOperation[] = []
  const emitted = new Set<FileSystemOperation>()
  function emit(item: FileSystemOperation) {
    if (emitted.has(item)) return
    for (const move of movesBeforeDelete.get(item.uuid) ?? []) emit(move)
    if (placements.get(item.uuid) === item) {
      let parent = after.get(item.uuid)?.parentUuid
      while (parent) {
        const placement = placements.get(parent)
        if (placement) {
          emit(placement)
          break
        }
        parent = after.get(parent)?.parentUuid
      }
    }
    // 上一步可能已移动或重命名了祖先，子操作须读取此时的实际源路径。
    if (item.type === 'move' || item.type === 'rename') {
      item.path = currentPath(item.uuid)
      if (item.type === 'rename') {
        const parent = before.get(item.uuid)?.parentUuid
        item.newPath = parent ? currentPath(parent) + '/' + item.newName : item.newName
      }
    }
    if (item.type === 'create' || item.type === 'move' || item.type === 'rename') {
      placed.add(item.uuid)
    }
    emitted.add(item)
    ordered.push(item)
  }
  for (const item of operations) emit(item)
  return ordered
}
