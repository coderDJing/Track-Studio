import type { SectionKind } from './sectionResult'

const productKinds = {
  intro: 'intro',
  verse: 'body',
  up: 'build',
  chorus: 'lift',
  down: 'breakdown',
  bridge: 'bridge',
  outro: 'outro'
} as const satisfies Record<SectionKind, string>

export type ProductSectionKind = (typeof productKinds)[SectionKind]

export function isMeasuredKind(value: unknown): value is SectionKind {
  return typeof value === 'string' && Object.hasOwn(productKinds, value)
}

export function productSectionKind(kind: SectionKind): ProductSectionKind {
  return productKinds[kind]
}

const measuredKinds = new Map<ProductSectionKind, SectionKind>(
  (Object.keys(productKinds) as SectionKind[]).map((kind) => [productKinds[kind], kind])
)

export function isProductSectionKind(value: unknown): value is ProductSectionKind {
  return typeof value === 'string' && measuredKinds.has(value as ProductSectionKind)
}

export function measuredSectionKind(kind: ProductSectionKind | SectionKind): SectionKind {
  return isMeasuredKind(kind) ? kind : measuredKinds.get(kind)!
}

export function sectionLabel(kind: string, variant: number): string {
  return variant ? kind + '_' + variant : kind
}
