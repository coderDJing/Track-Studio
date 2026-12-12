import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'

type DeckKey = HorizontalBrowseDeckKey
type BeatSyncDeckSnapshot = Pick<
  HorizontalBrowseTransportDeckSnapshot,
  'syncEnabled' | 'syncLock' | 'leader'
>

export type HorizontalBrowseBeatSyncDecks = {
  leader: DeckKey
  follower: DeckKey
}

type ResolveHorizontalBrowseBeatSyncDecksParams = {
  deck: DeckKey
  hasDeckSong: (deck: DeckKey) => boolean
  resolveTransportDeckSnapshot: (deck: DeckKey) => BeatSyncDeckSnapshot
}

const isFullBeatSyncDeck = (snapshot: BeatSyncDeckSnapshot) =>
  snapshot.syncEnabled && snapshot.syncLock === 'full'

type PlaybackSnapshot = BeatSyncDeckSnapshot &
  Pick<HorizontalBrowseTransportDeckSnapshot, 'playing' | 'playingAudible' | 'renderCurrentSec'>

const hasRunningClock = (snapshot: PlaybackSnapshot) =>
  snapshot.playing && (snapshot.playingAudible || snapshot.renderCurrentSec < 0)

// Master 可以关闭自己的 Sync。从轨锁定且两轨都在走时，两条大波形才共用播放时钟。
export const resolveHorizontalBrowseSyncedPlaybackLeader = (
  top: PlaybackSnapshot,
  bottom: PlaybackSnapshot
): DeckKey | null => {
  if (top.leader === bottom.leader || !hasRunningClock(top) || !hasRunningClock(bottom)) return null
  if (!isFullBeatSyncDeck(top.leader ? bottom : top)) return null
  return top.leader ? 'top' : 'bottom'
}

export const resolveOtherHorizontalBrowseDeck = (deck: DeckKey): DeckKey =>
  deck === 'top' ? 'bottom' : 'top'

export const resolveHorizontalBrowseBeatSyncDecks = ({
  deck,
  hasDeckSong,
  resolveTransportDeckSnapshot
}: ResolveHorizontalBrowseBeatSyncDecksParams): HorizontalBrowseBeatSyncDecks | null => {
  const otherDeck = resolveOtherHorizontalBrowseDeck(deck)
  if (!hasDeckSong(deck) || !hasDeckSong(otherDeck)) return null
  const deckSnapshot = resolveTransportDeckSnapshot(deck)
  const otherSnapshot = resolveTransportDeckSnapshot(otherDeck)
  const deckFullSync = isFullBeatSyncDeck(deckSnapshot)
  const otherFullSync = isFullBeatSyncDeck(otherSnapshot)
  if (!deckFullSync && !otherFullSync) return null
  if (deckSnapshot.leader) {
    return otherFullSync ? { leader: deck, follower: otherDeck } : null
  }
  if (otherSnapshot.leader) {
    return deckFullSync ? { leader: otherDeck, follower: deck } : null
  }
  if (deckFullSync) {
    return { leader: otherDeck, follower: deck }
  }
  if (otherFullSync) {
    return { leader: deck, follower: otherDeck }
  }
  return null
}
