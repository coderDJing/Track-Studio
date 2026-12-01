import type { HeadConfig, PageData } from 'vitepress'

export const siteUrl = 'https://coderdjing.github.io/Track-Studio/'

function pageUrl(file: string) {
  return new URL(file.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, ''), siteUrl).href
}

export function buildSeoHead(page: PageData, hasTranslation: boolean): HeadConfig[] {
  const file = page.relativePath
  const english = file.startsWith('en/')
  const localFile = file.replace(/^en\//, '')
  const isHome = localFile === 'index.md'
  const url = pageUrl(file)
  const imageUrl = `${siteUrl}assets/og-track-studio-${english ? 'en' : 'zh'}.png`
  const { title, description } = page
  const head: HeadConfig[] = [
    ['link', { rel: 'canonical', href: url }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'Track Studio' }],
    ['meta', { property: 'og:locale', content: english ? 'en_US' : 'zh_CN' }],
    ['meta', { property: 'og:title', content: title }],
    ['meta', { property: 'og:description', content: description }],
    ['meta', { property: 'og:url', content: url }],
    ['meta', { property: 'og:image', content: imageUrl }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:title', content: title }],
    ['meta', { name: 'twitter:description', content: description }],
    ['meta', { name: 'twitter:image', content: imageUrl }]
  ]

  if (hasTranslation) {
    const zhUrl = pageUrl(localFile)
    head.push(
      ['link', { rel: 'alternate', hreflang: 'zh-CN', href: zhUrl }],
      ['link', { rel: 'alternate', hreflang: 'en-US', href: pageUrl(`en/${localFile}`) }],
      ['link', { rel: 'alternate', hreflang: 'x-default', href: zhUrl }]
    )
  }

  if (isHome) {
    head.push([
      'script',
      { type: 'application/ld+json' },
      JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: 'Track Studio',
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Windows, macOS',
        inLanguage: ['zh-CN', 'en-US'],
        url,
        image: imageUrl,
        downloadUrl: 'https://github.com/coderDJing/Track-Studio/releases/latest',
        description
      })
    ])
  }

  return head
}
