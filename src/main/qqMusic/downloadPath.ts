import path from 'node:path'

export const getQqDownloadRoot = (databaseDir: string) =>
  path.resolve(databaseDir, '.qqmusic', 'downloads')
