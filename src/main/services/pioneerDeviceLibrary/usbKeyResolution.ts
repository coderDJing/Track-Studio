import { normalizeCamelotKey, resolveCanonicalClassicKey } from '../../../shared/keyDisplay'

export type UsbKeyTableRow = {
  id: number
  name: string
}

export type ResolvedUsbKeyAssignment = {
  keyId: number
  keyName: string
}

/**
 * 为 Pioneer U 盘（单库或双库同步模式）解析要写入的 key_id 与调性名称。
 * 双库同步模式下保证返回的 (keyId, keyName) 在两套目录中完全一致且不覆盖任何已有不同名行。
 */
export function resolvePioneerUsbKeyAssignment(
  requestedKey: string,
  primaryRows: readonly UsbKeyTableRow[],
  companionRows?: readonly UsbKeyTableRow[]
): ResolvedUsbKeyAssignment {
  const targetCamelot = normalizeCamelotKey(requestedKey)
  const canonicalName = resolveCanonicalClassicKey(requestedKey)
  if (!targetCamelot || !canonicalName) {
    throw new Error('不支持写入该调性')
  }

  if (!companionRows) {
    const existing = primaryRows.find(
      (row) => row.id > 0 && normalizeCamelotKey(row.name) === targetCamelot
    )
    if (existing) return { keyId: existing.id, keyName: existing.name }
    const maxId = primaryRows.reduce((max, row) => (row.id > max ? row.id : max), 0)
    return { keyId: maxId + 1, keyName: canonicalName }
  }

  const primaryById = new Map(primaryRows.map((row) => [row.id, row.name]))
  const companionById = new Map(companionRows.map((row) => [row.id, row.name]))

  for (const row of primaryRows) {
    if (
      row.id > 0 &&
      companionById.get(row.id) === row.name &&
      normalizeCamelotKey(row.name) === targetCamelot
    ) {
      return { keyId: row.id, keyName: row.name }
    }
  }
  for (const row of primaryRows) {
    if (
      row.id > 0 &&
      !companionById.has(row.id) &&
      normalizeCamelotKey(row.name) === targetCamelot
    ) {
      return { keyId: row.id, keyName: row.name }
    }
  }
  for (const row of companionRows) {
    if (row.id > 0 && !primaryById.has(row.id) && normalizeCamelotKey(row.name) === targetCamelot) {
      return { keyId: row.id, keyName: row.name }
    }
  }

  const maxPrimary = primaryRows.reduce((max, row) => (row.id > max ? row.id : max), 0)
  const maxCompanion = companionRows.reduce((max, row) => (row.id > max ? row.id : max), 0)
  return {
    keyId: Math.max(maxPrimary, maxCompanion) + 1,
    keyName: canonicalName
  }
}
