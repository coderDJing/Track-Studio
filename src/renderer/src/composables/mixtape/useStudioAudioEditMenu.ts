import type { IMenu } from 'src/types/globals'
import openContextMenu from '../../components/rightClickMenu'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useMixtapeStudioUi } from './useMixtapeStudioUi'
import { clearTrackAutomation } from './useStudioClearCurves'
import { useMixtapeShortcutLabels } from './useMixtapeShortcutLabels'

export function useStudioAudioEditMenu(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  studio: ReturnType<typeof useMixtapeStudioUi>,
  blocked: () => boolean
) {
  const splits = ui.trackSplits
  const { formatChord } = useMixtapeShortcutLabels()
  async function paste(project: string) {
    const timeline = mix.timelineRootRef.value
    if (!timeline) return
    timeline.focus({ preventScroll: true })
    let done = false
    const report = (ok: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      window.removeEventListener('paste', check)
      if (!ok && mix.mixtapePlaylistId.value === project)
        ui.showToast(mix.t('mixtape.studio.splitPasteFailed'))
    }
    // The normal timeline paste handler validates the project, sources and clip data.
    const check = (event: ClipboardEvent) => report(event.defaultPrevented)
    const timer = setTimeout(() => report(false), 1200)
    window.addEventListener('paste', check)
    try {
      if (!(await window.electron.ipcRenderer.invoke('mixtape:paste-selection', project)))
        report(false)
    } catch (error) {
      console.error('[mixtape] paste selection failed', error)
      report(false)
    }
  }
  return async (event: MouseEvent) => {
    if (blocked()) return
    const project = mix.mixtapePlaylistId.value
    const anchor = event.currentTarget as HTMLElement
    const selection = splits.active.value
    const playing = splits.target.value
    const row = selection
      ? mix.laneTracks.value.flat().find((r) => r.track.id === selection.id)
      : playing
    const pointMenu: IMenu[] = []
    if (playing) {
      pointMenu.push({ menuName: 'mixtape.studio.trackSplit', shortcutKey: formatChord('Mod+E') })
      if (playing.track.studioSplitPoints?.length) {
        pointMenu.push(
          { menuName: 'mixtape.studio.splitChoose' },
          { menuName: 'mixtape.studio.trackJoin', shortcutKey: formatChord('Mod+J') }
        )
      }
    }
    if (row)
      pointMenu.push({ menuName: 'mixtape.studio.wholeRange', shortcutKey: formatChord('Mod+A') })
    const clips: IMenu[] = []
    if (selection)
      clips.push(
        { menuName: 'mixtape.studio.cutRange', shortcutKey: formatChord('Mod+X') },
        { menuName: 'mixtape.studio.copyRange', shortcutKey: formatChord('Mod+C') }
      )
    clips.push({ menuName: 'mixtape.studio.splitPaste', shortcutKey: formatChord('Mod+V') })
    const remove: IMenu[] = []
    if (selection) {
      clips.push({ menuName: 'mixtape.studio.duplicateRange', shortcutKey: formatChord('Mod+D') })
      remove.push(
        { menuName: 'mixtape.studio.splice', shortcutKey: 'Del' },
        { menuName: 'mixtape.studio.clearCurveRange' }
      )
    }
    if (row?.track.studioSplitPoints?.length) remove.push({ menuName: 'mixtape.studio.splitClear' })
    const item = await openContextMenu({
      fitContent: true,
      clickEvent: event,
      menuArr: [pointMenu, clips, remove].filter((group) => group.length),
      isValid: () =>
        project === mix.mixtapePlaylistId.value &&
        anchor.isConnected &&
        !blocked() &&
        splits.active.value === selection
    })
    if (item === 'cancel') return
    const action = item.menuName
    if (action === 'mixtape.studio.splitPaste') return paste(project)
    if (action === 'mixtape.studio.trackSplit' || action === 'mixtape.studio.trackJoin')
      return splits.command(action === 'mixtape.studio.trackJoin')
    if (
      action === 'mixtape.studio.splitChoose' &&
      playing &&
      splits.target.value?.track.id === playing.track.id
    )
      return splits.choose(
        playing,
        splits.clock(playing).display(playing.track.studioSplitPoints),
        mix.playheadSec.value - playing.startSec
      )
    if (!row) return
    if (action === 'mixtape.studio.wholeRange')
      return splits.select(row, { start: 0, end: mix.resolveTrackDurationSeconds(row.track) })
    if (action === 'mixtape.studio.splitClear') return splits.clear(row)
    if (!selection) return
    if (action === 'mixtape.studio.clearCurveRange')
      return clearTrackAutomation(mix, ui, studio, row, selection.span, ui.showToast)
    if (action === 'mixtape.studio.splice') selection.run('splice')
    if (action === 'mixtape.studio.duplicateRange') selection.run('duplicate')
    if (action === 'mixtape.studio.copyRange') selection.run('clipboard')
    if (action === 'mixtape.studio.cutRange') selection.run('cut')
  }
}
