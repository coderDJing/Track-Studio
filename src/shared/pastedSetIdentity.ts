import { splitArtistNames } from './artistNames'

export const normalize = (value: string) =>
  value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const ordinal = /^\s*(?:\d{1,3}(?:\.(?!\d)|[)、])\s*|\d{1,3}\s+-\s+|[-•]\s+)/
const leadingTrackNoPattern = /^\s*(\d{1,3})(?:\.(?!\d)|[)、])\s*|^\s*(\d{1,3})\s+-\s+/
const timelinePrefix =
  /^(?:\[(?:\d{1,3}:)?\d{1,3}:[0-5]\d\]\s*|\((?:\d{1,3}:)?\d{1,3}:[0-5]\d\)\s*|(?:\d{1,3}:)?\d{1,3}:[0-5]\d\s+(?![-–—/|]))/

export const stripNumber = (text: string) => text.replace(ordinal, '').trim()

/** 与 stripNumber 使用同一套序号前缀，只取出 1–999 的曲目序号。 */
export function readLeadingTrackNo(text: string): number | undefined {
  const digits = text.match(leadingTrackNoPattern)
  const raw = digits?.[1] ?? digits?.[2]
  if (!raw) return undefined
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

export const cleanLine = (text: string) =>
  stripNumber(text.normalize('NFKC').trim().replace(timelinePrefix, '')).replace(timelinePrefix, '')
export const withoutExt = (text: string) => text.replace(/\.[a-z0-9]{2,5}$/i, '')

// Try boundaries independently: the hyphens in Jay-Z and Abre-Alas belong to their names.
export function fieldPairs(line: string) {
  const pairs: Array<{ left: string; right: string; spaced: boolean }> = []
  const groups = [...line.matchAll(/\([^()]*\)|\[[^\[\]]*\]/g)]
  let groupIndex = 0
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    const group = groups[groupIndex]
    if (group && i === group.index) {
      i += group[0].length - 1
      groupIndex++
      continue
    }
    if (!'-–—/|\t'.includes(c)) continue
    const left = line.slice(0, i).trim()
    const right = line.slice(i + 1).trim()
    if (left && right)
      pairs.push({
        left,
        right,
        spaced: c === '\t' || /\s/.test(line[i - 1]) || /\s/.test(line[i + 1])
      })
  }
  return pairs
}

// 文件名在没有标签时按「艺人 - 标题」读取；已有艺人标签时用它对齐左右两侧。
export function fileFields(stem: string, artist: string) {
  const pairs = fieldPairs(stem)
  const tagged = normalize(stripNumber(artist))
  if (tagged) {
    const forward = pairs.find((pair) => normalize(stripNumber(pair.left)) === tagged)
    if (forward) return { title: forward.right, artist }
    const reverse = pairs.find((pair) => normalize(stripNumber(pair.right)) === tagged)
    if (reverse) return { title: reverse.left, artist }
    return { title: stem, artist }
  }
  const pair = pairs.find((item) => item.spaced) || (pairs.length === 1 ? pairs[0] : undefined)
  return pair ? { title: pair.right, artist: pair.left } : { title: stem, artist }
}

const chineseVersions: Record<string, string> = {
  加长版: 'extended',
  加長版: 'extended',
  延长版: 'extended',
  延長版: 'extended',
  电台版: 'radio',
  電台版: 'radio',
  广播版: 'radio',
  廣播版: 'radio',
  现场版: 'live',
  現場版: 'live',
  伴奏版: 'instrumental',
  纯伴奏: 'instrumental',
  純伴奏: 'instrumental',
  纯净版: 'clean',
  純淨版: 'clean',
  消音版: 'clean',
  原版: 'original',
  原始版: 'original',
  混音版: 'remix',
  混音: 'remix',
  重混版: 'remix',
  国语版: 'mandarin version',
  國語版: 'mandarin version',
  粤语版: 'cantonese version',
  粵語版: 'cantonese version',
  中文版: 'chinese version',
  英文版: 'english version',
  不插电版: 'unplugged',
  不插電版: 'unplugged'
}
const chineseVersion = new RegExp(Object.keys(chineseVersions).join('|'), 'g')
const chineseSuffix = new RegExp('(' + Object.keys(chineseVersions).join('|') + ')$')
const englishVersion =
  /\b(?:mix|remix|edit|bootleg|live|clean|dirty|explicit|instrumental|acapella|acappella|extended|dub|remaster(?:ed)?|version|radio|vip|rework|mashup)\b/i
export const isVersion = (v: string) => chineseSuffix.test(v.trim()) || englishVersion.test(v)
export const versionKey = (v: string) =>
  normalize(v.replace(chineseVersion, (m) => ' ' + chineseVersions[m] + ' '))
    .replace(/\bextended (?:mix|version)\b/g, 'extended')
    .replace(/\bradio (?:edit|version)\b/g, 'radio')
    .replace(/\boriginal mix\b/g, 'original')

const featured = /(?:^|\s)(?:feat(?:uring)?|ft)\.?\s+(.+)$/i
function extractCredits(text: string, guests: Set<string>) {
  const add = (value: string) =>
    splitArtistNames(value).forEach((name) => guests.add(normalize(name)))
  const base = text.replace(
    /[(\[]\s*(?:feat(?:uring)?|ft)\.?\s+([^()[\]]+)[)\]]/gi,
    (_, names: string) => {
      add(names)
      return ' '
    }
  )
  return base
    .replace(featured, (_, names: string) => {
      add(names)
      return ''
    })
    .trim()
}

export function parseIdentity(rawTitle: string, rawArtist: string) {
  const versions = new Set<string>()
  const guests = new Set<string>()
  let base = rawTitle
    .normalize('NFKC')
    .replace(/【/g, '[')
    .replace(/】/g, ']')
    .replace(/[(\[]([^()[\]]+)[)\]]/g, (whole, label: string) => {
      if (!isVersion(label) || /^(?:feat(?:uring)?|ft)\.?\s/i.test(label.trim())) return whole
      versions.add(versionKey(label))
      return ' '
    })
    .trim()
  const suffix = base.match(/\s+[-–—]\s+(.+)$/)
  if (suffix && isVersion(suffix[1])) {
    versions.add(versionKey(suffix[1]))
    base = base.slice(0, suffix.index)
  }
  base = extractCredits(base, guests)
  const plain =
    base.match(chineseSuffix) ||
    base.match(
      /\s+(extended(?: mix| version)?|radio edit|original mix|clean edit|dirty edit|instrumental version)$/i
    )
  if (plain && plain.index) {
    versions.add(versionKey(plain[1]))
    base = base.slice(0, plain.index)
  }
  const artist = normalize(extractCredits(stripNumber(rawArtist.normalize('NFKC')), guests))
  return { title: normalize(base), artist, guests, versions }
}

export const signature = (fields: Set<string>) => [...fields].sort().join('|')

function identifyingNumbers(text: string) {
  return (
    text
      .match(
        /\p{N}+|\b(?:part|pt|vol|volume|chapter|disc|cd)\s+(?:[ivxlcdm]+|one|two|three|four|five)\b|第[一二三四五六七八九十百零〇两兩]+/gu
      )
      ?.join('|') || ''
  )
}

export function near(a: string, b: string) {
  if (a === b) return true
  if (
    Math.min(a.length, b.length) < 5 ||
    Math.abs(a.length - b.length) > 1 ||
    identifyingNumbers(a) !== identifyingNumbers(b)
  )
    return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length !== b.length)
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  )
}
