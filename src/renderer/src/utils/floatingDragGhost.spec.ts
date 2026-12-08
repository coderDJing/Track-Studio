import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearFloatingGhost,
  extractFileBaseName,
  hideNativeDragImage,
  startTrackFloatingGhost,
  startTreeFloatingGhost
} from './floatingDragGhost'
import { calculateDragApproach } from '@renderer/composables/rekordboxDesktop/useRekordboxTreeUtils'

class StubElement extends EventTarget {
  tagName: string
  className = ''
  textContent = ''
  style: Record<string, string> = {}
  attributes = new Map<string, string>()
  children: StubElement[] = []
  parentNode: StubElement | null = null
  isConnected = false

  readonly classList = {
    add: (...names: string[]) => {
      const set = new Set(this.className.split(/\s+/).filter(Boolean))
      for (const name of names) set.add(name)
      this.className = [...set].join(' ')
    },
    contains: (name: string) => this.className.split(/\s+/).filter(Boolean).includes(name)
  }

  constructor(tagName: string) {
    super()
    this.tagName = tagName.toLowerCase()
  }

  setAttribute(key: string, value: string) {
    this.attributes.set(key, value)
  }

  appendChild<T extends StubElement>(child: T): T {
    child.parentNode = this
    child.isConnected = this.isConnected
    this.children.push(child)
    this.propagateConnected(child, this.isConnected)
    return child
  }

  append(...nodes: StubElement[]) {
    for (const node of nodes) this.appendChild(node)
  }

  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((item) => item !== this)
      this.parentNode = null
    }
    this.propagateConnected(this, false)
  }

  private propagateConnected(node: StubElement, connected: boolean) {
    node.isConnected = connected
    for (const child of node.children) this.propagateConnected(child, connected)
  }

  getBoundingClientRect() {
    return { x: 0, y: 0, left: 0, top: 0, right: 240, bottom: 44, width: 240, height: 44 }
  }

  matchesClass(cls: string): boolean {
    return this.classList.contains(cls)
  }

  findAllByClass(cls: string): StubElement[] {
    const out: StubElement[] = []
    for (const child of this.children) {
      if (child.matchesClass(cls)) out.push(child)
      out.push(...child.findAllByClass(cls))
    }
    return out
  }

  findFirstByClass(cls: string): StubElement | null {
    return this.findAllByClass(cls)[0] ?? null
  }
}

describe('floatingDragGhost & tree drag approach', () => {
  let body: StubElement
  let winTarget: EventTarget

  beforeEach(() => {
    body = new StubElement('body')
    body.isConnected = true
    winTarget = new EventTarget()

    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: winTarget.addEventListener.bind(winTarget),
      removeEventListener: winTarget.removeEventListener.bind(winTarget),
      dispatchEvent: winTarget.dispatchEvent.bind(winTarget)
    })
    vi.stubGlobal('document', {
      body,
      createElement: (tag: string) => new StubElement(tag),
      createElementNS: (_ns: string, tag: string) => new StubElement(tag)
    })
  })

  afterEach(() => {
    clearFloatingGhost(false)
    vi.unstubAllGlobals()
  })

  it('extracts base names from Windows and POSIX paths cleanly', () => {
    expect(extractFileBaseName('D:\\Music\\Club\\Bicep - Glue.flac')).toBe('Bicep - Glue')
    expect(extractFileBaseName('/Users/dj/Tracks/Strobe.mp3')).toBe('Strobe')
    expect(extractFileBaseName('NoExtensionTrack')).toBe('NoExtensionTrack')
    expect(extractFileBaseName('')).toBe('')
  })

  it('renders a stacked multi-track floating ghost card with DJ metadata and count badge', () => {
    const ghost = startTrackFloatingGhost(
      { clientX: 120, clientY: 200 },
      {
        title: 'Glue',
        artist: 'Bicep',
        techText: '130 · 4A',
        count: 4,
        countLabel: '4 首'
      }
    ) as unknown as StubElement

    expect(ghost).not.toBeNull()
    expect(ghost.findAllByClass('song-ghost-drag__plate').length).toBe(2)
    expect(ghost.findFirstByClass('song-ghost-drag__title')?.textContent).toBe('Glue')
    expect(ghost.findFirstByClass('song-ghost-drag__artist')?.textContent).toBe('Bicep')
    expect(ghost.findFirstByClass('song-ghost-drag__tech')?.textContent).toBe('130 · 4A')
    expect(ghost.findFirstByClass('song-ghost-drag__badge')?.textContent).toBe('4 首')
    expect(ghost.style.transform).toBe('translate3d(134px, 212px, 0)')
  })

  it('clamps floating ghost inside viewport bounds and reveals copy badge on copy dragover', async () => {
    const ghost = startTrackFloatingGhost(
      { clientX: 1260, clientY: 790 },
      {
        title: 'Track A',
        count: 1
      }
    ) as unknown as StubElement

    // 1280 - 240 - 8 = 1032, 800 - 44 - 8 = 748
    expect(ghost.style.transform).toBe('translate3d(1032px, 748px, 0)')
    const modeBadge = ghost.findFirstByClass('song-ghost-drag__mode')
    expect(modeBadge?.style.display).toBe('none')

    const overEvent = new Event('dragover', { cancelable: true })
    Object.assign(overEvent, {
      clientX: 300,
      clientY: 220,
      dataTransfer: { dropEffect: 'copy' }
    })
    overEvent.preventDefault()
    winTarget.dispatchEvent(overEvent)

    await Promise.resolve()
    expect(ghost.style.transform).toBe('translate3d(314px, 232px, 0)')
    expect(modeBadge?.style.display).toBe('')

    winTarget.dispatchEvent(new Event('dragend'))
    expect(ghost.classList.contains('is-leaving')).toBe(true)
  })

  it('renders tree node floating ghost card with kind icon and count badge', () => {
    const ghost = startTreeFloatingGhost(
      { clientX: 40, clientY: 90 },
      {
        title: 'Peak Time Techno',
        kind: 'set',
        countText: '28'
      }
    ) as unknown as StubElement

    expect(ghost.findFirstByClass('song-ghost-drag__card--tree')).not.toBeNull()
    expect(ghost.findFirstByClass('song-ghost-drag__title')?.textContent).toBe('Peak Time Techno')
    expect(ghost.findFirstByClass('song-ghost-drag__tree-count')?.textContent).toBe('28')
  })

  it('replaces native drag image synchronously with a 1x1 hidden element', () => {
    const setDragImage = vi.fn()
    const event = {
      dataTransfer: { setDragImage }
    } as unknown as DragEvent

    hideNativeDragImage(event)
    expect(setDragImage).toHaveBeenCalledTimes(1)
    const imgEl = setDragImage.mock.calls[0]?.[0] as StubElement
    expect(imgEl.className).toBe('song-ghost-drag-image')
  })

  it('computes proportional tree drop zones for folders and playlists', () => {
    expect(calculateDragApproach(4, true, 24)).toBe('top')
    expect(calculateDragApproach(12, true, 24)).toBe('center')
    expect(calculateDragApproach(21, true, 24)).toBe('bottom')
    expect(calculateDragApproach(10, false, 24)).toBe('top')
    expect(calculateDragApproach(14, false, 24)).toBe('bottom')
  })
})
