import { open, unlink } from 'node:fs/promises'
import path from 'node:path'

const writeNewPlaylist = async (playlistPath: string, contents: string): Promise<boolean> => {
  const file = await open(playlistPath, 'wx').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') return null
    throw error
  })
  if (!file) return false

  try {
    try {
      await file.writeFile(contents, 'utf8')
    } finally {
      await file.close()
    }
  } catch (error) {
    await unlink(playlistPath)
    throw error
  }
  return true
}

const buildWpl = (stem: string, fileNames: string[]) => {
  const media = fileNames.map((fileName) => {
    const escaped = fileName
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/\t/g, '&#9;')
    return `      <media src=".\\${escaped}" />`
  })
  return [
    '\uFEFF<?wpl version="1.0"?>',
    '<smil>',
    '  <head>',
    `    <meta name="ItemCount" content="${fileNames.length}" />`,
    `    <title>${stem}</title>`,
    '  </head>',
    '  <body>',
    '    <seq>',
    ...media,
    '    </seq>',
    '  </body>',
    '</smil>',
    ''
  ].join('\r\n')
}

export const writeSetFolderPlaylists = async (folderPath: string, exportedPaths: string[]) => {
  const fileNames = exportedPaths.map((filePath) => {
    const fileName = path.basename(filePath)
    if (!fileName || /[\r\n]/.test(fileName)) {
      throw new Error('Invalid M3U8 entry filename')
    }
    return fileName
  })
  const m3u8 = ['#EXTM3U', ...fileNames.map((fileName) => './' + fileName), ''].join('\n')
  const needsWpl = fileNames.some(
    (fileName) => Buffer.byteLength(fileName, 'utf8') > fileName.length
  )

  for (let index = 1; ; index += 1) {
    const stem = index === 1 ? 'SET' : `SET (${index})`
    const m3u8Path = path.join(folderPath, stem + '.m3u8')
    if (!(await writeNewPlaylist(m3u8Path, m3u8))) continue
    if (!needsWpl) return

    let wroteWpl = false
    try {
      wroteWpl = await writeNewPlaylist(
        path.join(folderPath, stem + '.wpl'),
        buildWpl(stem, fileNames)
      )
      if (wroteWpl) return
    } finally {
      if (!wroteWpl) await unlink(m3u8Path)
    }
  }
}
