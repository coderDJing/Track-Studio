/** 专辑缺轨用的曲号 / 专辑艺人。只读现有标签，不凭文件名或文件夹补。 */

export type AlbumIdentity = {
  albumArtist: string
  trackNo: number | null
  trackTotal: number | null
  discNo: number | null
}

export const EMPTY_ALBUM_IDENTITY: AlbumIdentity = {
  albumArtist: '',
  trackNo: null,
  trackTotal: null,
  discNo: null
}

/** 曲号、碟号、曲目总数只接受正整数。过大的总数多半是坏标签，不当证据。 */
export function positiveTagInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 99) {
    return value
  }
  if (typeof value === 'string' && /^[1-9]\d?$/.test(value.trim())) return Number(value.trim())
  return null
}

export function normalizeTagText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
}

type AlbumIdentityCommon = {
  albumartist?: string | null
  track?: { no?: number | null; of?: number | null } | null
  disk?: { no?: number | null; of?: number | null } | null
}

export function albumIdentityFromCommon(
  common: AlbumIdentityCommon | null | undefined
): AlbumIdentity {
  const albumArtist = typeof common?.albumartist === 'string' ? common.albumartist.trim() : ''
  return {
    albumArtist,
    trackNo: positiveTagInt(common?.track?.no),
    trackTotal: positiveTagInt(common?.track?.of),
    discNo: positiveTagInt(common?.disk?.no)
  }
}

/** 曲库缓存里没有这些键时返回 null，体检会再读文件。键在但值为空，表示已经读过。 */
export function albumIdentityFromRecord(
  record: Record<string, unknown> | null | undefined
): AlbumIdentity | null {
  if (!record) return null
  const known =
    'albumArtist' in record || 'trackNo' in record || 'trackTotal' in record || 'discNo' in record
  if (!known) return null
  return {
    albumArtist: typeof record.albumArtist === 'string' ? record.albumArtist.trim() : '',
    trackNo: positiveTagInt(record.trackNo),
    trackTotal: positiveTagInt(record.trackTotal),
    discNo: positiveTagInt(record.discNo)
  }
}
