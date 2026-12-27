const screens = {
  library: 'softwareScreenshot',
  mix: 'mixtapeScreenshot',
  energy: 'screens/energy',
  order: 'screens/order',
  bridge: 'screens/bridge',
  stem: 'screens/stem',
  dedup: 'screens/dedup',
  usb: 'screens/usb',
  smart: 'screens/smart',
  quality: 'screens/quality',
  paste: 'screens/paste',
  video: 'screens/video',
  wheel: 'screens/wheel'
}

export type Screen = keyof typeof screens
export const previewSizes = 'min(90vw, 1120px)'

export function workspaceImages(assets: string, english: boolean, kind: Screen) {
  const path = assets + screens[kind] + (english ? '' : '_cn')
  const suffix =
    kind === 'library' ? '.webp?v=decks-expanded' : kind === 'mix' ? '.webp?v=studio-200' : '.png'
  return { light: path + '_light' + suffix, dark: path + suffix }
}

export function previewSources(original: string) {
  if (!original.includes('.webp')) return
  const preview = original.replace('/assets/', '/assets/workspace-previews/')
  const sizes = [480, 800, 1280].map(
    (width) => preview.replace('.webp', '-' + width + '.webp') + ' ' + width + 'w'
  )
  return [...sizes, original + ' 2400w'].join(', ')
}
