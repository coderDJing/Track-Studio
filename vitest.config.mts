import { resolve } from 'node:path'
import { configDefaults, defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { nodeScriptSuites } from './tests/nodeScriptSuites'

export default defineConfig({
  plugins: [vue()],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          exclude: [
            ...configDefaults.exclude,
            ...nodeScriptSuites,
            '**/rust_package/**',
            '**/CoverThumbnailImage.spec.ts',
            '**/HorizontalBrowseDeckButtons.spec.ts',
            '**/HorizontalBrowseCuePanels.spec.ts',
            '**/HorizontalBrowseDeckInfoCard.spec.ts',
            '**/CuratedLibrarySyncSettings.spec.ts',
            '**/TagFilterPicker.spec.ts',
            '**/SongListSidePanel.spec.ts',
            '**/SongListTagPanel.spec.ts',
            '**/trackReanalysisDialog.spec.ts',
            '**/globalSongSearchDialog.spec.ts',
            '**/setPackageImportDialog.spec.ts',
            '**/rightClickMenu.spec.ts',
            '**/IcloudLibraryFull.spec.ts',
            '**/cloudPlayerRouting.spec.ts',
            '**/ScreeningUndoNotice.spec.ts',
            '**/SongListShared.spec.ts',
            '**/IcloudLibraryPanel.spec.ts',
            '**/PioneerRecordings.spec.ts',
            '**/UsbCleanupDialog.spec.ts',
            '**/UsbImportDialog.spec.ts',
            '**/Compatibility*.spec.ts',
            '**/usbCleanupMedia.spec.ts',
            '**/BottomInfoAreaTotalRow.i18n.spec.ts',
            '**/useWaveformPreviewPlayer.icloud.spec.ts'
          ]
        }
      },
      {
        extends: true,
        test: {
          name: 'vue-client',
          include: [
            '**/CoverThumbnailImage.spec.ts',
            '**/HorizontalBrowseDeckButtons.spec.ts',
            '**/HorizontalBrowseCuePanels.spec.ts',
            '**/HorizontalBrowseDeckInfoCard.spec.ts',
            '**/CuratedLibrarySyncSettings.spec.ts',
            '**/TagFilterPicker.spec.ts',
            '**/SongListSidePanel.spec.ts',
            '**/SongListTagPanel.spec.ts',
            '**/trackReanalysisDialog.spec.ts',
            '**/globalSongSearchDialog.spec.ts',
            '**/setPackageImportDialog.spec.ts',
            '**/rightClickMenu.spec.ts',
            '**/IcloudLibraryFull.spec.ts',
            '**/cloudPlayerRouting.spec.ts',
            '**/ScreeningUndoNotice.spec.ts',
            '**/SongListShared.spec.ts',
            '**/IcloudLibraryPanel.spec.ts',
            '**/PioneerRecordings.spec.ts',
            '**/UsbCleanupDialog.spec.ts',
            '**/UsbImportDialog.spec.ts',
            '**/Compatibility*.spec.ts',
            '**/usbCleanupMedia.spec.ts',
            '**/BottomInfoAreaTotalRow.i18n.spec.ts',
            '**/useWaveformPreviewPlayer.icloud.spec.ts'
          ],
          environment: './tests/vueClientEnvironment.ts'
        }
      }
    ]
  },
  resolve: {
    alias: {
      '@renderer': resolve(import.meta.dirname, 'src/renderer/src'),
      '@shared': resolve(import.meta.dirname, 'src/shared')
    }
  }
})
