import { metadataNumberFields, metadataTextFields } from '@shared/trackMetadataEdit'
import type { ITrackMetadataDetail, ITrackMetadataUpdatePayload } from 'src/types/globals'

type MetadataDraft = Record<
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
