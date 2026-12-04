import path from 'node:path'
import store from '../store'
import {
  resolveMixtapeStemModelByProfile,
  type MixtapeStemProfile
} from '../../shared/mixtapeStemProfiles'

export function isMashupTrackAsset(file: string) {
  return (
    !!store.databaseDir &&
    path.dirname(file) === path.join(store.databaseDir, 'mixtape-assets') &&
    /^track-[0-9a-f]{64}\.wav$/.test(path.basename(file))
  )
}

export const mashupStemRoles = ['vocal', 'inst', 'bass', 'drums'] as const

export function mashupStemPaths(directory: string, profile: MixtapeStemProfile) {
  return {
    stemModel: resolveMixtapeStemModelByProfile(profile),
    stemVocalPath: path.join(directory, 'vocal.wav'),
    stemInstPath: path.join(directory, 'inst.wav'),
    stemBassPath: path.join(directory, 'bass.wav'),
    stemDrumsPath: path.join(directory, 'drums.wav')
  }
}
