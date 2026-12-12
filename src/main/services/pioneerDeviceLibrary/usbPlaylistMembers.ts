import type { UsbPlaylistEntry } from './usbWriteModel'

/** Return original row indices, retaining the relative order of repeated occurrences. */
export const usbMemberPermutation = (
  current: readonly number[],
  target: readonly number[],
  message: string
): number[] => {
  if (current.length !== target.length) throw new Error(message)
  const indices = new Map<number, number[]>()
  for (let index = current.length - 1; index >= 0; index--) {
    const id = current[index]
    const group = indices.get(id) ?? []
    group.push(index)
    indices.set(id, group)
  }
  return target.map((id) => {
    const index = indices.get(id)?.pop()
    if (index === undefined) throw new Error(message)
    return index
  })
}

export const orderedUsbEntries = (entries: UsbPlaylistEntry[], playlistId: number) => {
  const rows = entries
    .filter((e) => e.playlistId === playlistId)
    .sort((a, b) => a.entryIndex - b.entryIndex)
  if (rows.some((row, i) => i && rows[i - 1].entryIndex === row.entryIndex))
    throw new Error('歌单成员序号重复，无法安全修改')
  return rows
}

export type UsbMemberRemoval = {
  playlistId: number
  trackIds: number[]
  memberPositions?: number[]
}

export const resolveUsbRemoval = (rows: UsbPlaylistEntry[], removal: UsbMemberRemoval) => {
  const { trackIds, memberPositions } = removal
  const positions = new Map<number, number>()
  rows.forEach(({ trackId }, index) => positions.set(trackId, positions.has(trackId) ? -1 : index))
  const selected = memberPositions ?? trackIds.map((id) => positions.get(id) ?? -1)
  if (
    selected.length !== trackIds.length ||
    new Set(selected).size !== selected.length ||
    selected.some((pos, i) => !Number.isSafeInteger(pos) || rows[pos]?.trackId !== trackIds[i])
  )
    throw new Error('所选曲目已不在歌单中或位置不明确，请刷新后重试')
  return selected.map((pos) => rows[pos])
}
