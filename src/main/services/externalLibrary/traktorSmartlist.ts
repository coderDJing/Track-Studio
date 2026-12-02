import type { ExternalLibraryTrack } from '../../../shared/externalLibrary'

type Predicate = (track: ExternalLibraryTrack) => boolean

const textFields = new Map<string, (track: ExternalLibraryTrack) => string | undefined>([
  ['COMMENT', (t) => t.comment],
  ['ARTIST', (t) => t.artist],
  ['TITLE', (t) => t.title],
  ['GENRE', (t) => t.genre],
  ['LABEL', (t) => t.label],
  ['RELEASE', (t) => t.album],
  ['FILEPATH', (t) => t.filePath],
  ['FILENAME', (t) => t.filePath.split(/[\\/]/).pop()]
])

const numberFields = new Map<string, (track: ExternalLibraryTrack) => number | undefined>([
  ['BPM', (t) => t.bpm],
  ['RATING', (t) => t.rating ?? 0],
  ['TIME', (t) => t.durationSec]
])

function localDate(value?: string) {
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value || '')
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN
}

function numericComparison(a: number, op: string, b: number) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  switch (op) {
    case '==':
      return a === b
    case '!=':
      return a !== b
    case '>=':
      return a >= b
    case '<=':
      return a <= b
    case '>':
      return a > b
    case '<':
      return a < b
    default:
      return false
  }
}

// Parse only persisted fields. Session-only rules require Traktor's running state.
export function parseTraktorSmartlist(query: string, today = new Date()): Predicate | null {
  if (!query || query.length > 8192) return null
  const tokens =
    query.match(
      /"(?:\\.|[^"\\])*"|(?:MONTHS|DAYS)_AGO\(\d+\)|\$\w+|!%|!=|==|<=|>=|[()<>&|%]|[+-]?\d+(?:\.\d+)?|\S/g
    ) || []
  let pos = 0
  const condition = (depth: number): Predicate | null => {
    if (depth > 24) return null
    if (tokens[pos] === '(') {
      pos++
      const nested = disjunction(depth + 1)
      return tokens[pos++] === ')' ? nested : null
    }
    const field = tokens[pos++],
      op = tokens[pos++],
      value = tokens[pos++]
    if (!field?.startsWith('$') || !op || !value) return null
    const name = field.slice(1)
    const text = textFields.get(name)
    if (
      text &&
      ['%', '!%', '==', '!='].includes(op) &&
      value.startsWith('"') &&
      value.endsWith('"')
    ) {
      const needle = value
        .slice(1, -1)
        .replace(/\\(["\\])/g, '$1')
        .toLowerCase()
      return (track) => {
        const haystack = (text(track) || '').toLowerCase()
        const match = op.includes('%') ? haystack.includes(needle) : haystack === needle
        return op.startsWith('!') ? !match : match
      }
    }
    if (!['==', '!=', '>=', '<=', '>', '<'].includes(op)) return null
    const numeric = numberFields.get(name)
    if (numeric && /^[+-]?\d+(?:\.\d+)?$/.test(value))
      return (track) => numericComparison(Number(numeric(track)), op, Number(value))
    if (name === 'IMPORTDATE') {
      const relative = /^(MONTHS|DAYS)_AGO\((\d{1,4})\)$/.exec(value)
      let cutoff = localDate(value.replace(/^"|"$/g, ''))
      if (relative) {
        const date = new Date(today.getFullYear(), today.getMonth(), today.getDate())
        if (relative[1] === 'DAYS') date.setDate(date.getDate() - Number(relative[2]))
        else {
          const day = date.getDate()
          date.setDate(1)
          date.setMonth(date.getMonth() - Number(relative[2]))
          date.setDate(
            Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate())
          )
        }
        cutoff = date.getTime()
      }
      if (Number.isFinite(cutoff))
        return (track) => numericComparison(localDate(track.dateAdded), op, cutoff)
    }
    return null
  }
  const conjunction = (depth: number): Predicate | null => {
    const conditions = [condition(depth)]
    while (tokens[pos] === '&') {
      pos++
      conditions.push(condition(depth))
    }
    return conditions.every((c): c is Predicate => !!c)
      ? (t) => conditions.every((c) => c(t))
      : null
  }
  const disjunction = (depth: number): Predicate | null => {
    const branches = [conjunction(depth)]
    while (tokens[pos] === '|') {
      pos++
      branches.push(conjunction(depth))
    }
    return branches.every((b): b is Predicate => !!b) ? (t) => branches.some((b) => b(t)) : null
  }
  const predicate = disjunction(0)
  return pos === tokens.length ? predicate : null
}
