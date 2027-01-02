import type { IMenu } from '../../../types/globals'

// Apply presentation order after source restrictions, availability and selection are resolved.
export function arrangeLibraryMenu(groups: IMenu[][], scope: 'tracks' | 'playlist'): IMenu[][] {
  const remaining = new Map(groups.flat().map((item) => [item.menuName, item]))
  const take = (...names: IMenu['menuName'][]): IMenu[] =>
    names.flatMap((name) => {
      const item = remaining.get(name)
      remaining.delete(name)
      return item ? [item] : []
    })
  const section = (name: IMenu['menuName'], ...names: IMenu['menuName'][]): IMenu[] => {
    const children = take(...names)
    if (children.length > 1 && (name === 'common.menuMoveTo' || name === 'common.menuCopyTo')) {
      return [
        {
          menuName: name,
          children: children.map((item) => ({
            ...item,
            labelKey: item.menuName.endsWith('ToFilter') ? 'library.filter' : 'library.curated'
          }))
        }
      ]
    }
    return children.length > 1 ? [{ menuName: name, children }] : children
  }
  const primary =
    scope === 'tracks'
      ? [
          ...take(
            'recycleBin.restoreToOriginal',
            'netease.downloadToLocal',
            'library.addToSet',
            'library.viewSetLocations',
            'library.addToMixtape'
          ),
          ...section('common.menuMoveTo', 'library.moveToFilter', 'library.moveToCurated'),
          ...section('common.menuCopyTo', 'library.copyToFilter', 'library.copyToCurated')
        ]
      : [
          ...section('common.menuPane', 'playlist.showInLeftPane', 'playlist.showInRightPane'),
          ...take(
            'playlist.autoMix',
            'savedFilters.edit',
            'savedFilters.duplicate',
            'library.createPlaylist',
            'library.createSetPlaylist',
            'library.pasteSet',
            'library.createFolder',
            'library.createSetFolder',
            'library.createMixtape',
            'common.rename',
            'tracks.importTracks',
            'playlist.recentImports',
            'library.importSetPackage'
          )
        ]
  const search = take('similarTracks.menu', 'tracks.neteaseSearch', 'tracks.spotifySearch')
  const searchItems = search.flatMap((item) =>
    item.children && !item.disabled
      ? item.children.map((child) => ({ ...child, labelPrefixKey: item.menuName }))
      : [item]
  )
  const actions = [
    ...section(
      'common.menuExport',
      'tracks.exportTracks',
      'usbImport.menu',
      'savedFilters.exportToFolder',
      'library.exportSetPackage',
      'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks',
      'rekordboxXmlExport.menuExportSelectedTracks',
      'rekordboxDesktop.menuCreatePlaylistFromPlaylist',
      'rekordboxXmlExport.menuExportPlaylist',
      'library.writeToSeratoPlaylist',
      'library.writeToTraktorPlaylist',
      'library.writeToEngineDjPlaylist',
      'icloud.exportCloud'
    ),
    ...(searchItems.length > 1
      ? [{ menuName: 'common.menuFindMusic' as const, children: searchItems }]
      : searchItems),
    ...take('cueBatch.menu'),
    ...section(
      scope === 'tracks' ? 'common.menuTrackTools' : 'common.menuPlaylistTools',
      'tracks.editMetadata',
      'metadata.filenameMenu',
      'metadata.autoFillMenu',
      'playlist.batchRename',
      'tracks.prioritizeAnalysis',
      'tracks.clearTrackCache',
      'tracks.lockAnalysis',
      'tracks.unlockAnalysis',
      'tracks.writeFrkbAnalysisToDevice',
      'tracks.restoreUsbNativeAnalysis',
      'tracks.analyzeMissingTracks',
      'tracks.reanalyzePlaylist',
      'fingerprints.analyzeAndAdd',
      'playlist.fingerprintDeduplicate',
      'tracks.detectAudioQuality',
      'tracks.convertFormat',
      'tracks.convertNonMp3ToMp3',
      'stemSeparation.menu',
      'bpmFix.menu',
      'playlist.setPreflight'
    ),
    ...take('playlist.calculateSetDuration', 'tracks.showInFileExplorer')
  ]
  const removal = take(
    'library.removeFromSet',
    'netease.removeFromPlaylist',
    'netease.removeLocalFile',
    'tracks.deleteTracks',
    'recycleBin.permanentlyDeleteTracks',
    'tracks.deleteAllAbove',
    'playlist.emptyPlaylist',
    'playlist.deletePlaylist',
    'savedFilters.remove',
    'common.delete',
    'recycleBin.permanentlyDelete'
  )
  return [primary, actions, [...remaining.values()], removal].filter((group) => group.length)
}
