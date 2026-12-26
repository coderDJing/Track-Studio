import type { AudioQualityCheckKind } from '@shared/audioQualityDetection'
import { t } from './translate'

export const qualityKinds: AudioQualityCheckKind[] = [
  'fakeLossless',
  'fakeHighBitrate',
  'fakeHiRes',
  'fake24Bit'
]

export const qualityOutcomes = ['suspicious', 'inconclusive', 'looksOk', 'unchecked'] as const
export const qualityConditions = [...qualityOutcomes, ...qualityKinds]

export function qualityConditionLabel(value: string) {
  if (!qualityConditions.some((key) => key === value)) return ''
  return qualityKinds.some((kind) => kind === value)
    ? t('collectionHealth.copyQuality.suspicious', { kind: t('audioQuality.kind.' + value) })
    : t('collectionHealth.quality.' + value)
}
