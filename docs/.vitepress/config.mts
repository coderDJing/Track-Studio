import { defineConfig } from 'vitepress'
import { appBridgeViteConfig } from './appBridge'
import { buildSeoHead, siteUrl } from './seo'
import { previewSizes, previewSources, workspaceImages } from './workspaceImages'

export default defineConfig({
  title: 'Track Studio',
  description: 'Track Studio — DJ 音乐整理与演出准备工作站',
  base: '/Track-Studio/',
  appearance: true,
  // 首页直接渲染应用的真实组件，需要应用的别名与导入约定
  vite: appBridgeViteConfig,
  lastUpdated: true,
  cleanUrls: true,
  sitemap: { hostname: siteUrl },
  transformHead({ page, siteData }) {
    if (page !== 'index.md' && page !== 'en/index.md') return []
    const images = workspaceImages(siteData.base + 'assets/', page === 'en/index.md', 'library')
    // VitePress applies the saved theme in the head, before this preload and before Vue starts.
    return [
      [
        'script',
        {},
        `{
      const link = document.createElement('link')
      link.rel = 'preload'
      link.as = 'image'
      link.fetchPriority = 'high'
      link.imageSizes = ${JSON.stringify(previewSizes)}
      link.imageSrcset = document.documentElement.classList.contains('dark')
        ? ${JSON.stringify(previewSources(images.dark))}
        : ${JSON.stringify(previewSources(images.light))}
      document.head.appendChild(link)
    }`
      ]
    ]
  },
  transformPageData(page, { siteConfig }) {
    // Route-owned tags are rendered in the initial HTML and updated on client navigation.
    const file = page.relativePath
    const counterpart = file.startsWith('en/') ? file.slice(3) : `en/${file}`
    const hasTranslation = siteConfig.pages.includes(counterpart)
    page.frontmatter.hasTranslation = hasTranslation
    page.frontmatter.head = [
      ...(page.frontmatter.head ?? []),
      ...buildSeoHead(page, hasTranslation)
    ]
  },

  locales: {
    root: {
      label: '简体中文',
      lang: 'zh-CN',
      themeConfig: {
        nav: [
          { text: '首页', link: '/' },
          { text: '完整功能', link: '/features' }
        ],
        outline: { label: '本页目录', level: 2 }
      }
    },
    en: {
      label: 'English',
      lang: 'en-US',
      link: '/en/',
      themeConfig: {
        nav: [
          { text: 'Home', link: '/en/' },
          { text: 'Features', link: '/en/features' }
        ]
      },
      description:
        'Track Studio is a DJ library and set preparation workspace for Windows and macOS.'
    }
  },

  themeConfig: {
    logo: '/assets/icon.webp',
    socialLinks: [{ icon: 'github', link: 'https://github.com/coderDJing/Track-Studio' }]
  },

  head: [
    ['link', { rel: 'icon', href: '/Track-Studio/assets/icon.webp' }],
    ['meta', { name: 'color-scheme', content: 'light dark' }]
  ]
})
