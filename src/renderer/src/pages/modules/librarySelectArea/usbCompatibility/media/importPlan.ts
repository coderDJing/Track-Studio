import type { Catalog, CatalogList, Library, ResolvedTrack } from '@shared/usbCompatibilityCatalog'

export type ImportMode = 'new' | 'existing' | 'structure'
export type Edition = Library | 'both'
type Source = { id: string; library: Library }
export type CopyGroup = {
  title: string
  folders: string[]
  /** Separate SETs preserve two different Cue/grid definitions for the same source file. */
  edition?: Library
  sources: Source[]
}
type Selection = Map<string, ResolvedTrack>
type Pair = Partial<Record<Library, CatalogList>> & { equal: boolean; ambiguous?: boolean }
const libraries: Library[] = ['deviceLibrary', 'oneLibrary']

export const editionName = (side?: Library) => {
  if (!side) return ''
  return side === 'deviceLibrary' ? 'Device Library' : 'OneLibrary'
}

function selectedLists(catalog: Catalog, selected: Selection) {
  const byId = new Map<string, CatalogList>()
  for (const list of catalog.playlists) {
    const trackIds = list.trackIds.filter((id) => selected.has(id))
    byId.set(list.libraryType + list.id, { ...list, trackIds })
  }
  const pairs: Pair[] = []
  const uncertain = new Set<string>()
  for (const diff of catalog.differences) {
    if (diff.status === 'uncertain') {
      for (const library of libraries) {
        if (diff[library] !== undefined) uncertain.add(library + diff[library])
      }
    }
    if (diff.deviceLibrary === undefined || diff.oneLibrary === undefined) continue
    const deviceLibrary = byId.get('deviceLibrary' + diff.deviceLibrary)
    const oneLibrary = byId.get('oneLibrary' + diff.oneLibrary)
    if (!deviceLibrary || !oneLibrary) continue
    if (!deviceLibrary.trackIds.length && !oneLibrary.trackIds.length) continue
    const equal =
      diff.status === 'same' &&
      deviceLibrary.trackIds.length === oneLibrary.trackIds.length &&
      deviceLibrary.trackIds.every(
        (id, i) => id === oneLibrary.trackIds[i] && selected.get(id)?.comparison === 'same'
      )
    pairs.push({ deviceLibrary, oneLibrary, equal })
    byId.delete('deviceLibrary' + diff.deviceLibrary)
    byId.delete('oneLibrary' + diff.oneLibrary)
  }
  // Never infer equivalence from playlist titles. Unmatched lists retain their identity.
  for (const list of byId.values()) {
    if (list.trackIds.length)
      pairs.push({
        [list.libraryType]: list,
        equal: false,
        ambiguous: uncertain.has(list.libraryType + list.id)
      })
  }
  return pairs
}

export function describeSelection(catalog: Catalog, resolved: ResolvedTrack[]) {
  const selected = new Map(resolved.map((row) => [row.id, row]))
  const pairs = selectedLists(catalog, selected)
  const different = resolved.filter((row) => row.comparison === 'different').length
  const unknown = resolved.filter((row) => row.comparison === 'unknown').length
  const changedLists = pairs.filter(
    (pair) => pair.deviceLibrary && pair.oneLibrary && !pair.equal
  ).length
  const affected = resolved.filter(
    (row) => row.deviceLibrary && row.oneLibrary && row.comparison !== 'same'
  )
  const inLists = new Set<string>()
  for (const pair of pairs) {
    for (const side of libraries) {
      for (const id of pair[side]?.trackIds ?? []) inLists.add(id)
    }
  }
  const loose = resolved.filter(({ id }) => !inLists.has(id))
  const ambiguous = pairs.filter((pair) => pair.ambiguous)
  const ambiguousBoth = libraries.every((side) => ambiguous.some((pair) => pair[side]))
  return {
    selected,
    pairs,
    different,
    affected,
    unknown,
    changedLists,
    ambiguousCount: ambiguous.length,
    ambiguousBoth,
    loose,
    dual: catalog.libraries.length > 1,
    choose: affected.length > 0 || changedLists > 0 || ambiguousBoth
  }
}

type SelectionInfo = ReturnType<typeof describeSelection>

// A single SET follows the source order. Repeated plays in an individual playlist
// remain repeated. Flattening several playlists keeps the first occurrence.
function inOrder(pairs: Pair[], side: Library, loose: ResolvedTrack[]) {
  const lists = pairs.flatMap((pair) => pair[side] ?? pair.deviceLibrary ?? pair.oneLibrary ?? [])
  const ids = lists.flatMap((list) => list.trackIds)
  const order = lists.length === 1 ? ids : [...new Set(ids)]
  for (const row of loose) order.push(row.id)
  return order
}

function sourcesFor(ids: string[], selected: Selection, preferred: Library, both: boolean) {
  const sources: Source[] = []
  const other = preferred === 'deviceLibrary' ? 'oneLibrary' : 'deviceLibrary'
  for (const id of ids) {
    const row = selected.get(id)
    if (row?.[preferred]) sources.push({ id, library: preferred })
    else if (!both && row?.[other]) sources.push({ id, library: other })
  }
  return sources
}

export function planImport(
  info: SelectionInfo,
  mode: ImportMode,
  choice: Edition | undefined,
  unassignedTitle: string
) {
  const { selected, pairs, choose, loose } = info
  const groups: CopyGroup[] = []
  const chosen = choose ? choice : undefined
  const defaultSide = pairs.some((pair) => pair.deviceLibrary) ? 'deviceLibrary' : 'oneLibrary'
  const sides: Library[] = chosen === 'both' ? libraries : [chosen ?? defaultSide]
  function add(title: string, folders: string[], sources: Source[], edition?: Library) {
    if (sources.length) groups.push({ title, folders, sources, edition })
  }
  if (!choose || chosen) {
    if (mode !== 'structure') {
      for (const side of sides) {
        const applicable = info.ambiguousBoth
          ? pairs.filter((pair) => !pair.ambiguous || pair[side])
          : pairs
        const ids = inOrder(applicable, side, loose)
        add(
          '',
          [],
          sourcesFor(ids, selected, side, chosen === 'both'),
          chosen === 'both' ? side : undefined
        )
      }
    } else {
      for (const pair of pairs) {
        const single = !pair.deviceLibrary || !pair.oneLibrary
        const only = pair.deviceLibrary ?? pair.oneLibrary
        if (!only) continue
        if (pair.equal) {
          add(only.name, only.folders, sourcesFor(only.trackIds, selected, only.libraryType, false))
          continue
        }
        if (single) {
          if (pair.ambiguous && info.ambiguousBoth) {
            if (sides.includes(only.libraryType)) {
              add(
                only.name,
                only.folders,
                sourcesFor(only.trackIds, selected, only.libraryType, true),
                only.libraryType
              )
            }
            continue
          }
          // Keep unpaired playlists distinct, including ambiguous names. Use the
          // user's metadata choice only where both libraries have the track.
          const divergent = only.trackIds.some((id) => {
            const item = selected.get(id)
            return item?.deviceLibrary && item.oneLibrary && item.comparison !== 'same'
          })
          for (const side of divergent ? sides : [only.libraryType]) {
            add(
              only.name,
              only.folders,
              sourcesFor(only.trackIds, selected, side, false),
              divergent ? side : info.dual ? only.libraryType : undefined
            )
          }
          continue
        }
        for (const side of sides) {
          const list = pair[side]
          if (list)
            add(list.name, list.folders, sourcesFor(list.trackIds, selected, side, true), side)
        }
      }
      if (loose.length) {
        const divergent = loose.some(
          (row) => row.deviceLibrary && row.oneLibrary && row.comparison !== 'same'
        )
        const separate = divergent && chosen === 'both'
        for (const side of separate ? libraries : [sides[0]]) {
          add(
            unassignedTitle,
            [],
            sourcesFor(
              loose.map(({ id }) => id),
              selected,
              side,
              separate
            ),
            separate ? side : undefined
          )
        }
      }
    }
  }
  const included = new Set<string>()
  let bytes = 0
  let entries = 0
  for (const group of groups) {
    // appendSetCustodyItems stores one managed audio copy per file within each SET.
    const copies = new Set(group.sources.map(({ id }) => id))
    for (const id of copies) {
      bytes += selected.get(id)?.bytes ?? 0
      included.add(id)
    }
    entries += group.sources.length
  }
  return { groups, bytes, entries, excluded: selected.size - included.size }
}
