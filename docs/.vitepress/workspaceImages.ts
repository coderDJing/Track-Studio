export const previewSizes =
  '(max-width: 640px) calc(100vw - 38px), (max-width: 880px) 90vw, min(89vw, 1260px)'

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

// A 1344 × 240 crop from (418, 370) in the 2400 × 1440 desktop capture.
// Both lanes share one image so the playhead and grid stay aligned when the viewport narrows.
export function beatDetailImage(original: string) {
  return original.replace('/assets/', '/assets/workspace-previews/').replace('.webp', '-beats.webp')
}
