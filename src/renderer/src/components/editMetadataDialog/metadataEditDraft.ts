import { resolveFilenameMetadata } from '@shared/filenameMetadata'
import { metadataNumberFields, metadataTextFields } from '@shared/trackMetadataEdit'
import type { ITrackMetadataDetail, ITrackMetadataUpdatePayload } from 'src/types/globals'

export interface FilenamePrefillSeed {
  title: string
  artist: string
  trackNo: string
}

export type MetadataDraft = Record<
  (typeof metadataTextFields)[number] | (typeof metadataNumberFields)[number],
  string
>

const positiveNumber = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null

export function createMetadataDraft(detail?: ITrackMetadataDetail): MetadataDraft {
  const draft = {} as MetadataDraft
  for (const field of metadataTextFields) draft[field] = detail?.[field] ?? ''
  for (const field of metadataNumberFields) {
    const value = positiveNumber(detail?.[field])
    draft[field] = value === null ? '' : String(value)
  }
  return draft
}

const emptyFilenameSeed = (): FilenamePrefillSeed => ({ title: '', artist: '', trackNo: '' })

/** 把文件名解析结果放进可编辑草稿。不会改原始明细，也不会写文件。 */
export function applyFilenamePrefill(detail: ITrackMetadataDetail) {
  const resolved = resolveFilenameMetadata({
    filePath: detail.filePath,
    fileName: detail.fileName,
    fileExtension: detail.fileExtension,
    title: detail.title,
    artist: detail.artist,
    trackNo: detail.trackNo
  })
  const draft = createMetadataDraft(detail)
  const seed = emptyFilenameSeed()
  if (resolved.fromFilename.title && resolved.title && resolved.title !== draft.title) {
    draft.title = resolved.title
    seed.title = resolved.title
  }
  if (resolved.fromFilename.artist && resolved.artist && resolved.artist !== draft.artist) {
    draft.artist = resolved.artist
    seed.artist = resolved.artist
  }
  if (resolved.fromFilename.trackNo && resolved.trackNo) {
    const text = String(resolved.trackNo)
    if (text !== draft.trackNo) {
      draft.trackNo = text
      seed.trackNo = text
    }
  }
  return { draft, seed, fromFilename: resolved.fromFilename }
}

export function buildMetadataChanges(detail: ITrackMetadataDetail, draft: MetadataDraft) {
  const changes: Partial<ITrackMetadataUpdatePayload> = {}
  for (const field of metadataTextFields) {
    const value = draft[field].trim()
    if (value !== (detail[field] ?? '').trim()) changes[field] = value
  }
  for (const [number, total] of [
    ['trackNo', 'trackTotal'],
    ['discNo', 'discTotal']
  ] as const) {
    const nextNumber = positiveNumber(Number(draft[number]))
    const nextTotal = positiveNumber(Number(draft[total]))
    if (
      nextNumber !== positiveNumber(detail[number]) ||
      nextTotal !== positiveNumber(detail[total])
    ) {
      changes[number] = nextNumber
      changes[total] = nextTotal
    }
  }
  return changes
}
