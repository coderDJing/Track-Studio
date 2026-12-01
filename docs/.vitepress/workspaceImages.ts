export const previewSizes =
  '(max-width: 640px) calc(100vw - 32px), (max-width: 880px) 92vw, min(55vw, 780px)'

export function workspaceImages(assets: string, english: boolean, kind: 'library' | 'mix') {
  const name = kind === 'library' ? 'softwareScreenshot' : 'mixtapeScreenshot'
  const version = kind === 'library' ? 'beat-sync-128' : 'dance-selections'
  const path = assets + name + (english ? '' : '_cn')
  return { light: path + '_light.webp?v=' + version, dark: path + '.webp?v=' + version }
}

export function previewSources(original: string) {
  const preview = original.replace('/assets/', '/assets/workspace-previews/')
  return [480, 800, 1280]
    .map((width) => preview.replace('.webp', '-' + width + '.webp') + ' ' + width + 'w')
    .join(', ')
}
