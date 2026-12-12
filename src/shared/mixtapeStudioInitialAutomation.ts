import type { MixtapeEnvelopePoint } from './mixtapeEnvelopeBend'

export const studioInitialEnvelopeFields = [
  'volumeEnvelope',
  'lowEnvelope',
  'midEnvelope',
  'highEnvelope',
  'vocalEnvelope',
  'bassEnvelope',
  'instEnvelope',
  'drumsEnvelope'
] as const
export type StudioInitialEnvelopeField = (typeof studioInitialEnvelopeFields)[number]
export type StudioInitialEnvelopeKeys = Partial<Record<StudioInitialEnvelopeField, string>>
export type StudioInitialAutomation = Partial<
  Record<
    StudioInitialEnvelopeField,
    {
      before: MixtapeEnvelopePoint[]
      after: MixtapeEnvelopePoint[]
      afterKey?: string | null
    }
  >
>

export function isStudioInitialEnvelopeField(field: string): field is StudioInitialEnvelopeField {
  return studioInitialEnvelopeFields.some((candidate) => candidate === field)
}

export function studioInitialEnvelopeKey(points: unknown) {
  return JSON.stringify(Array.isArray(points) ? points : [])
}

export function readStudioInitialEnvelopeKeys(value: unknown): StudioInitialEnvelopeKeys {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const raw = value as Record<string, unknown>
  const keys: StudioInitialEnvelopeKeys = {}
  for (const field of studioInitialEnvelopeFields) {
    if (typeof raw[field] === 'string') keys[field] = raw[field]
  }
  return keys
}
