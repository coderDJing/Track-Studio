import {
  albumIdentityFromCommon,
  EMPTY_ALBUM_IDENTITY,
  type AlbumIdentity
} from '../../../shared/albumIdentity'

/** 只读文件里的专辑艺人、曲号和碟号，不写回音频标签。 */
export async function readAlbumIdentityFromFile(filePath: string): Promise<AlbumIdentity> {
  try {
    const metadataModule = await import('music-metadata')
    const metadata = await metadataModule.parseFile(filePath, { skipCovers: true, duration: false })
    return albumIdentityFromCommon(metadata.common)
  } catch {
    return { ...EMPTY_ALBUM_IDENTITY }
  }
}
