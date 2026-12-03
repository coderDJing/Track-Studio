export type WhatsNewRelease = {
  title: string
  tagName: string
  body: string
  publishedAt: string
  htmlUrl: string
  currentVersion: string
}

export type WhatsNewState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; release: WhatsNewRelease }
