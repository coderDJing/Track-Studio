// Run: pnpm exec vitest run .github/scripts/check-release-notes.spec.mjs
import { describe, expect, it, vi } from 'vitest'
import { checkReleaseNotes } from './check-release-notes.mjs'

const version = '2.0.2'
const en = '# Track Studio 2.0.2\nFind bridge tracks between your must-plays.'
const zh = '# Track Studio 2.0.2 中文更新说明\n可在必放曲之间查找过桥曲。'
const notes = en + '\n\n---\n\n' + zh

describe('stable release notes', () => {
  it('reads the notes for the exact stable tag', () => {
    const read = vi.fn(() => notes)
    checkReleaseNotes(version, read)
    expect(read).toHaveBeenCalledWith('.github/release-notes/2.0.2.md')
  })

  it('requires the notes to be in the release commit', () => {
    expect(() =>
      checkReleaseNotes(version, () => {
        throw new Error('missing from index')
      })
    ).toThrow('正式版缺少 .github/release-notes/2.0.2.md')
  })

  it.each([
    '',
    '**Full Changelog**: https://example.com/compare/2.0.1...2.0.2',
    notes + '\n[Full Changelog / 完整改动](https://example.com/compare)',
    en,
    zh,
    notes.replaceAll('2.0.2', '2.0.1'),
    en + '\n# Track Studio 2.0.2 中文更新说明\n<!-- 待补充 -->',
    '# Track Studio 2.0.2\n> 中文更新说明见下方。\n' + zh
  ])('rejects missing or incomplete copy (%#)', (copy) => {
    expect(() => checkReleaseNotes(version, () => copy)).toThrow()
  })

  it('leaves RC notes optional', () => {
    const read = vi.fn()
    checkReleaseNotes('2.0.2-rc.202612222235', read)
    expect(read).not.toHaveBeenCalled()
  })
})
