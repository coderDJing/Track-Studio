import { t } from './translate'

const exactMessages: Record<string, string> = {
  '库树后台更新尚未完成，请稍后再试': 'treeBusy',
  当前音乐库尚未打开: 'targetNotReady',
  '正在移动音乐库，暂时不能合并': 'targetMoving',
  '来源库已被替换，已停止来源清理': 'sourceReplaced',
  无法读取目标磁盘可用空间: 'capacityUnavailable',
  来源曲目分析数据无法解析: 'analysisInvalid',
  来源曲目分析数据无法在合并前验证: 'analysisInvalid',
  目标库缺少合并提交标记: 'commitMarkerMissing',
  目标库外键校验失败: 'targetForeignKeyInvalid',
  写入后的目标库外键检查失败: 'targetForeignKeyInvalid',
  发现无法识别的库合并恢复日志: 'recoveryJournalInvalid',
  来源精选库路径无效: 'curatedSourceInvalid',
  来源精选库清理后仍有残留节点: 'curatedSourceNotEmpty'
}

const prefixMessages: Record<string, string> = {
  '来源库根目录已变化：': 'sourceRootChanged',
  '来源库清单已变化：': 'sourceManifestChanged',
  '来源文件在合并过程中发生变化：': 'sourceFileChanged',
  '来源文件在复制过程中发生变化：': 'sourceFileChanged',
  '目标库缺少已提交节点：': 'targetNodeMissing',
  '目标目录超出库范围：': 'targetOutsideLibrary',
  '目标路径不能创建目录：': 'targetDirectoryInvalid',
  '目标目录父级无效：': 'targetParentInvalid',
  '暂存后的目标文件校验失败：': 'stagedFileInvalid',
  '目标文件校验和不匹配：': 'targetChecksumMismatch',
  '无法为文件分配唯一目标名：': 'uniqueFileNameFailed',
  '无法计算库相对路径：': 'relativePathFailed',
  '来源精选库包含无法按完整删除链路处理的节点：': 'curatedNodeUnsupported',
  '拒绝删除精选库外路径：': 'curatedPathOutside'
}

export const localizeLibraryMergeMessage = (message: string): string => {
  const key = exactMessages[message]
  if (key) return t(`migration.mergeErrors.${key}`)
  for (const [prefix, prefixKey] of Object.entries(prefixMessages)) {
    if (message.startsWith(prefix)) {
      return t(`migration.mergeErrors.${prefixKey}`, { detail: message.slice(prefix.length) })
    }
  }
  return message
}

export const getLibraryMergeErrorMessage = (value: unknown, busyCancelFailed: string): string => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return t('common.unknownError')
  const response = value as Record<string, unknown>
  const code = typeof response.code === 'string' ? response.code.trim().toUpperCase() : ''
  if (code === 'MERGE_ALREADY_ACTIVE') return t('migration.mergeAlreadyActive')
  if (code === 'LIBRARY_BUSY_CANCEL_FAILED') return busyCancelFailed
  const message = typeof response.message === 'string' ? response.message.trim() : ''
  return localizeLibraryMergeMessage(message) || t('common.unknownError')
}
