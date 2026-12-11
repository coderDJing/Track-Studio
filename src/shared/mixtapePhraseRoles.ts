import type { SongStructureSectionKind } from './songStructure'
export type VocalPhraseRole = 'chorus' | 'verse' | 'bridge'
export type BackingSection = 'drop' | 'groove' | 'breakdown' | 'intro' | 'outro' | 'build'
export type PhraseRoles = { vocal?: VocalPhraseRole; backing?: BackingSection }

export function sectionPhraseRoles(
  kind: SongStructureSectionKind
): PhraseRoles & { backing: BackingSection } {
  switch (kind) {
    case 'lift':
      return { backing: 'drop', vocal: 'chorus' }
    case 'body':
      return { backing: 'groove', vocal: 'verse' }
    case 'bridge':
      return { backing: 'breakdown', vocal: kind }
    default:
      return { backing: kind }
  }
}

const vocalLabels: [VocalPhraseRole, RegExp][] = [
  ['chorus', /\b(?:chorus|refrain|hook)(?=\b|\d)|副歌/i],
  ['verse', /\bverse(?=\b|\d)|主歌/i],
  ['bridge', /\bbridge(?=\b|\d)|桥段/i]
]
const backingLabels: [BackingSection, RegExp][] = [
  ['breakdown', /\b(?:break[ -]?)?down(?=\b|\d)|间奏/i],
  ['drop', /\bdrop(?=\b|\d)|落点/i],
  ['groove', /\bgroove(?=\b|\d)|律动/i],
  ['intro', /\bintro(?=\b|\d)|前奏/i],
  ['outro', /\boutro(?=\b|\d)|尾奏/i],
  ['build', /\b(?:build(?:[ -]?up)?|up)(?=\b|\d)|铺垫/i]
]

export function markedPhraseRoles(text: string): PhraseRoles {
  const words = text.replaceAll('_', ' ')
  const preChorus = /\bpre[ -]?chorus(?=\b|\d)|预副歌/i
  const backing =
    backingLabels.find(([, pattern]) => pattern.test(words))?.[0] ??
    (preChorus.test(words) ? 'build' : undefined)
  const vocal = vocalLabels.find(([, pattern]) => pattern.test(words.replace(preChorus, '')))?.[0]
  return { vocal, backing }
}

export function nearbyPhraseRoles(
  cues: readonly { sec: number; label?: string; comment?: string }[],
  start: number,
  radius: number
): PhraseRoles {
  const nearby = cues
    .filter((c) => Math.abs(c.sec - start) <= radius)
    .sort((a, b) => Math.abs(a.sec - start) - Math.abs(b.sec - start))
  for (const cue of nearby) {
    const roles = markedPhraseRoles([cue.label, cue.comment].join(' '))
    if (roles.vocal || roles.backing) return roles
  }
  return {}
}

const fit = {
  chorus: { drop: 1, groove: 0.75, breakdown: 0.55 },
  verse: { drop: 0.8, groove: 1, breakdown: 1 },
  bridge: { drop: 0.7, groove: 0.85, breakdown: 1 }
}

export function sectionFit(vocal?: VocalPhraseRole, backing?: BackingSection) {
  if (!vocal || !backing) return undefined
  if (backing === 'intro' || backing === 'outro') return 0.1
  if (backing === 'build') return 0.35
  return Object.hasOwn(fit, vocal) ? fit[vocal][backing] : undefined
}
