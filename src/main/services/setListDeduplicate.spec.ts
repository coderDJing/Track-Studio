// Run: pnpm exec vitest run src/main/services/setListDeduplicate.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mainFilePathKey } from '../filePathComparison'

const mocks = vi.hoisted(() => ({
  pathExists: vi.fn(),
  listSetItemsByPlaylist: vi.fn(),
  loadSetOrderBlocks: vi.fn(),
  getSongsAnalyseResult: vi.fn(),
  removeSetItemsByIdsWithCustodyCleanup: vi.fn(),
  fingerprintMode: 'pcm' as 'pcm' | 'file'
}))

vi.mock('fs-extra', () => ({
  default: { pathExists: mocks.pathExists },
  pathExists: mocks.pathExists
}))

vi.mock('../setListDb', () => ({
  listSetItemsByPlaylist: mocks.listSetItemsByPlaylist,
  loadSetOrderBlocks: mocks.loadSetOrderBlocks
}))

vi.mock('../store', () => ({
  default: {
    databaseDir: '/mock-db',
    settingConfig: {
      get fingerprintMode() {
        return mocks.fingerprintMode
      }
    }
  }
}))

vi.mock('../utils', () => ({
  getSongsAnalyseResult: mocks.getSongsAnalyseResult
}))

vi.mock('./setCustody', () => ({
  resolveSetItemAbsPath: (filePath: string) => filePath
}))

vi.mock('../ipc/setListHandlers', () => ({
  removeSetItemsByIdsWithCustodyCleanup: mocks.removeSetItemsByIdsWithCustodyCleanup
}))

import { deduplicateSetPlaylist, selectDuplicateSetItemIds } from './setListDeduplicate'

describe('selectDuplicateSetItemIds', () => {
  const identity = (p: string) => p

  it('keeps the earliest item for same-path and same-fingerprint duplicates when unlocked', () => {
    const items = [
      { id: 'i1', filePath: '/lib/a.mp3' },
      { id: 'i2', filePath: '/lib/b.mp3' },
      { id: 'i3', filePath: '/lib/a.mp3' },
      { id: 'i4', filePath: '/lib/a-copy.flac' }
    ]
    const hashes = new Map<string, string>([
      [mainFilePathKey('/lib/a.mp3'), 'hash-a'],
      [mainFilePathKey('/lib/b.mp3'), 'hash-b'],
      [mainFilePathKey('/lib/a-copy.flac'), 'hash-a']
    ])

    expect(selectDuplicateSetItemIds(items, new Set(), hashes, identity)).toEqual(['i3', 'i4'])
  })

  it('prefers keeping an item inside a locked order block over an earlier unlocked duplicate (3B)', () => {
    const items = [
      { id: 'unlocked-first', filePath: '/lib/a.mp3' },
      { id: 'locked-second', filePath: '/lib/a-copy.mp3' },
      { id: 'locked-third', filePath: '/lib/a-copy2.mp3' }
    ]
    const hashes = new Map<string, string>([
      [mainFilePathKey('/lib/a.mp3'), 'hash-a'],
      [mainFilePathKey('/lib/a-copy.mp3'), 'hash-a'],
      [mainFilePathKey('/lib/a-copy2.mp3'), 'hash-a']
    ])
    const locked = new Set(['locked-second', 'locked-third'])

    expect(selectDuplicateSetItemIds(items, locked, hashes, identity)).toEqual([
      'unlocked-first',
      'locked-third'
    ])
  })

  it('deduplicates pending and missing-file tracks by path without colliding different paths', () => {
    const items = [
      { id: 'n1', filePath: 'netease-pending:1901371647' },
      { id: 'n2', filePath: 'netease-pending:1901371647' },
      { id: 'q1', filePath: 'qqmusic-pending:liked:00123456789abc' },
      { id: 'q2', filePath: 'qqmusic-pending:liked:00123456789abc' },
      { id: 'm1', filePath: '/missing/one.mp3' },
      { id: 'm2', filePath: '/missing/one.mp3' },
      { id: 'm3', filePath: '/missing/two.mp3' }
    ]

    expect(selectDuplicateSetItemIds(items, new Set(), new Map(), identity)).toEqual([
      'n2',
      'q2',
      'm2'
    ])
  })
})

describe('deduplicateSetPlaylist', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fingerprintMode = 'pcm'
  })

  it('analyzes each unique existing local file once, skips pending/missing, and normalizes order blocks', async () => {
    mocks.listSetItemsByPlaylist.mockReturnValue([
      {
        id: 's1',
        playlistUuid: 'set-1',
        filePath: '/lib/track1.mp3',
        sortOrder: 1,
        createdAtMs: 1
      },
      {
        id: 's2',
        playlistUuid: 'set-1',
        filePath: '/lib/track1.mp3',
        sortOrder: 2,
        createdAtMs: 2
      },
      {
        id: 's3',
        playlistUuid: 'set-1',
        filePath: '/lib/track1-copy.mp3',
        sortOrder: 3,
        createdAtMs: 3
      },
      {
        id: 's4',
        playlistUuid: 'set-1',
        filePath: 'netease-pending:1901371647',
        sortOrder: 4,
        createdAtMs: 4
      },
      {
        id: 's5',
        playlistUuid: 'set-1',
        filePath: 'netease-pending:1901371647',
        sortOrder: 5,
        createdAtMs: 5
      },
      {
        id: 's6',
        playlistUuid: 'set-1',
        filePath: '/lib/missing.mp3',
        sortOrder: 6,
        createdAtMs: 6
      }
    ])
    mocks.loadSetOrderBlocks.mockReturnValue([{ id: 'blk-1', itemIds: ['s3', 's4'] }])
    mocks.pathExists.mockImplementation(async (p: string) => p !== '/lib/missing.mp3')
    mocks.getSongsAnalyseResult.mockResolvedValue({
      songsAnalyseResult: [
        { file_path: '/lib/track1.mp3', sha256_Hash: 'same-hash' },
        { file_path: '/lib/track1-copy.mp3', sha256_Hash: 'same-hash' }
      ],
      errorSongsAnalyseResult: []
    })
    mocks.removeSetItemsByIdsWithCustodyCleanup.mockResolvedValue(3)

    const summary = await deduplicateSetPlaylist({
      playlistUuid: 'set-1',
      progressId: 'prog-1'
    })

    // 只分析 2 个唯一存在的本地文件（s1/s2 合并为一个路径，pending 和 missing 跳过）
    expect(mocks.getSongsAnalyseResult).toHaveBeenCalledTimes(1)
    expect(mocks.getSongsAnalyseResult.mock.calls[0][0]).toEqual([
      '/lib/track1.mp3',
      '/lib/track1-copy.mp3'
    ])

    // s3 在锁定块中，所以保留 s3、移除 s1 和 s2；s4/s5 相同 pending 路径且 s4 在锁定块中，移除 s5
    expect(mocks.removeSetItemsByIdsWithCustodyCleanup).toHaveBeenCalledWith(['s1', 's2', 's5'])
    // 移除后调用 loadSetOrderBlocks 规范化持久化
    expect(mocks.loadSetOrderBlocks).toHaveBeenCalledWith('set-1')

    expect(summary).toMatchObject({
      scannedCount: 6,
      analyzeFailedCount: 0,
      duplicatesRemovedCount: 3,
      removedItemIds: ['s1', 's2', 's5'],
      fingerprintMode: 'pcm',
      progressId: 'prog-1'
    })
  })
})
