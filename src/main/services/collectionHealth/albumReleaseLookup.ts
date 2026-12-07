import { fetchDiscogsReleaseDocument, searchDiscogsReleases } from '../discogs'
import { fetchMusicBrainzReleaseDocument, searchMusicBrainzReleases } from '../musicBrainz'
import {
  parseDiscogsRelease,
  parseMusicBrainzRelease,
  selectDiscogsReleaseIds,
  selectMusicBrainzReleaseIds,
  type OfficialRelease,
  type ReleaseLookupResult
} from './albumReleaseMatch'

const failed = (): ReleaseLookupResult => ({ status: 'failed', releases: [] })

const loadDetails = async (
  ids: string[],
  signal: AbortSignal,
  fetchOne: (id: string, signal: AbortSignal) => Promise<unknown>,
  parse: (payload: unknown) => OfficialRelease | null
): Promise<OfficialRelease[]> => {
  const releases: OfficialRelease[] = []
  for (const id of ids) {
    if (signal.aborted) return releases
    try {
      const detail = await fetchOne(id, signal)
      const parsed = parse(detail)
      if (parsed) releases.push(parsed)
    } catch {
      // 单张详情失败就跳过，不把整次检索算成成功匹配。
    }
  }
  return releases
}

/** 只读检索。失败、没令牌、限流都变成 failed，调用方退回本地缺口。 */
export async function lookupAlbumReleases(
  album: string,
  artist: string,
  signal: AbortSignal
): Promise<ReleaseLookupResult[]> {
  const musicBrainz = async (): Promise<ReleaseLookupResult> => {
    try {
      const payload = await searchMusicBrainzReleases(album, artist, signal)
      const selected = selectMusicBrainzReleaseIds(payload, album, artist)
      if (selected.status === 'ambiguous') return { status: 'ambiguous', releases: [] }
      const releases = await loadDetails(
        selected.ids,
        signal,
        fetchMusicBrainzReleaseDocument,
        parseMusicBrainzRelease
      )
      if (selected.ids.length > 0 && releases.length === 0) return failed()
      return { status: 'ok', releases }
    } catch {
      return failed()
    }
  }
  const discogs = async (): Promise<ReleaseLookupResult> => {
    try {
      const payload = await searchDiscogsReleases(album, artist, signal)
      if (!payload) return failed()
      const selected = selectDiscogsReleaseIds(payload, album, artist)
      if (selected.status === 'ambiguous') return { status: 'ambiguous', releases: [] }
      const releases = await loadDetails(
        selected.ids,
        signal,
        fetchDiscogsReleaseDocument,
        parseDiscogsRelease
      )
      if (selected.ids.length > 0 && releases.length === 0) return failed()
      return { status: 'ok', releases }
    } catch {
      return failed()
    }
  }
  return await Promise.all([musicBrainz(), discogs()])
}
