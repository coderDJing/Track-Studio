import { resolve } from 'path'
import { readFile } from 'node:fs/promises'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

const inlineWasmPlugin = () => ({
  name: 'frkb-inline-wasm',
  enforce: 'pre' as const,
  async load(id: string) {
    const [filePath, query = ''] = id.split('?')
    if (!filePath.endsWith('.wasm') || !query.split('&').includes('inline')) return null
    const bytes = await readFile(filePath)
    const dataUrl = `data:application/wasm;base64,${bytes.toString('base64')}`
    return { code: `export default ${JSON.stringify(dataUrl)}`, moduleType: 'js' as const }
  }
})

const rendererDevPort = Number.parseInt(process.env.FRKB_DEV_SERVER_PORT || '', 10)
const rendererServer =
  Number.isInteger(rendererDevPort) && rendererDevPort > 0 && rendererDevPort <= 65535
    ? {
        port: rendererDevPort,
        strictPort: true
      }
    : undefined
const defaultLastFmApiKey = process.env.FRKB_LASTFM_API_KEY || process.env.LASTFM_API_KEY || ''
const defaultAcoustIdAppKey =
  process.env.FRKB_ACOUSTID_APP_KEY || process.env.FRKB_ACOUSTID_CLIENT_KEY || ''

export default defineConfig({
  main: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    },
    build: {
      rolldownOptions: {
        // Keep tokenizer error identities shared with the existing metadata parser.
        external: ['strtok3'],
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          qqMusicWorker: resolve(__dirname, 'src/main/qqMusic/worker.ts'),
          icloudMetadataWorker: resolve(__dirname, 'src/main/workers/icloudMetadataWorker.ts'),
          setAutoOrderWorker: resolve(__dirname, 'src/main/workers/setAutoOrderWorker.ts'),
          audioDecodeWorker: resolve(__dirname, 'src/main/workers/audioDecodeWorker.ts'),
          keyAnalysisWorker: resolve(__dirname, 'src/main/workers/keyAnalysisWorker.ts'),
          bpmFixRuntimeWorker: resolve(__dirname, 'src/main/workers/bpmFixRuntimeWorker.ts'),
          beatThisDeviceWorker: resolve(__dirname, 'src/main/workers/beatThisDeviceWorker.ts'),
          audioTimeBasisOffsetWorker: resolve(
            __dirname,
            'src/main/workers/audioTimeBasisOffsetWorker.ts'
          ),
          acoustIdFingerprintWorker: resolve(
            __dirname,
            'src/main/workers/acoustIdFingerprintWorker.ts'
          ),
          collectionHealthWorker: resolve(__dirname, 'src/main/workers/collectionHealthWorker.ts'),
          audioQualityWorker: resolve(__dirname, 'src/main/workers/audioQualityWorker.ts'),
          songListScanWorker: resolve(__dirname, 'src/main/workers/songListScanWorker.ts'),
          coverExtractionWorker: resolve(__dirname, 'src/main/workers/coverExtractionWorker.ts'),
          songCacheReadWorker: resolve(__dirname, 'src/main/workers/songCacheReadWorker.ts'),
          libraryCacheIoWorker: resolve(__dirname, 'src/main/workers/libraryCacheIoWorker.ts'),
          songSearchRebuildWorker: resolve(
            __dirname,
            'src/main/workers/songSearchRebuildWorker.ts'
          ),
          recycleBinDeleteWorker: resolve(__dirname, 'src/main/workers/recycleBinDeleteWorker.ts'),
          recycleBinCacheTransferWorker: resolve(
            __dirname,
            'src/main/workers/recycleBinCacheTransferWorker.ts'
          ),
          songListTrackCountWorker: resolve(
            __dirname,
            'src/main/workers/songListTrackCountWorker.ts'
          ),
          pioneerDeviceLibraryWorker: resolve(
            __dirname,
            'src/main/workers/pioneerDeviceLibraryWorker.ts'
          ),
          usbImportWorker: resolve(__dirname, 'src/main/workers/usbImportWorker.ts'),
          mixtapeRawWaveformWorker: resolve(
            __dirname,
            'src/main/workers/mixtapeRawWaveformWorker.ts'
          ),
          libraryMergeInspectWorker: resolve(
            __dirname,
            'src/main/workers/libraryMergeInspectWorker.ts'
          )
        },
        output: {
          format: 'cjs',
          // Window modules resolve ../preload and ../renderer from the main bundle directory.
          chunkFileNames: '[name]-[hash].js',
          entryFileNames: (chunk) => {
            if (chunk.name === 'qqMusicWorker') return 'workers/qqMusicWorker.js'
            if (chunk.name === 'icloudMetadataWorker') return 'workers/icloudMetadataWorker.js'
            if (chunk.name === 'setAutoOrderWorker') return 'workers/setAutoOrderWorker.js'
            if (chunk.name === 'audioDecodeWorker') {
              return 'workers/audioDecodeWorker.js'
            }
            if (chunk.name === 'keyAnalysisWorker') {
              return 'workers/keyAnalysisWorker.js'
            }
            if (chunk.name === 'beatThisDeviceWorker') {
              return 'workers/beatThisDeviceWorker.js'
            }
            if (chunk.name === 'bpmFixRuntimeWorker') {
              return 'workers/bpmFixRuntimeWorker.js'
            }
            if (chunk.name === 'audioTimeBasisOffsetWorker') {
              return 'workers/audioTimeBasisOffsetWorker.js'
            }
            if (chunk.name === 'acoustIdFingerprintWorker') {
              return 'workers/acoustIdFingerprintWorker.js'
            }
            if (chunk.name === 'collectionHealthWorker') {
              return 'workers/collectionHealthWorker.js'
            }
            if (chunk.name === 'audioQualityWorker') {
              return 'workers/audioQualityWorker.js'
            }
            if (chunk.name === 'songListScanWorker') {
              return 'workers/songListScanWorker.js'
            }
            if (chunk.name === 'coverExtractionWorker') {
              return 'workers/coverExtractionWorker.js'
            }
            if (chunk.name === 'songCacheReadWorker') {
              return 'workers/songCacheReadWorker.js'
            }
            if (chunk.name === 'libraryCacheIoWorker') {
              return 'workers/libraryCacheIoWorker.js'
            }
            if (chunk.name === 'songSearchRebuildWorker') {
              return 'workers/songSearchRebuildWorker.js'
            }
            if (chunk.name === 'recycleBinDeleteWorker') {
              return 'workers/recycleBinDeleteWorker.js'
            }
            if (chunk.name === 'recycleBinCacheTransferWorker') {
              return 'workers/recycleBinCacheTransferWorker.js'
            }
            if (chunk.name === 'songListTrackCountWorker') {
              return 'workers/songListTrackCountWorker.js'
            }
            if (chunk.name === 'pioneerDeviceLibraryWorker') {
              return 'workers/pioneerDeviceLibraryWorker.js'
            }
            if (chunk.name === 'usbImportWorker') {
              return 'workers/usbImportWorker.js'
            }
            if (chunk.name === 'mixtapeRawWaveformWorker') {
              return 'workers/mixtapeRawWaveformWorker.js'
            }
            if (chunk.name === 'libraryMergeInspectWorker') {
              return 'workers/libraryMergeInspectWorker.js'
            }
            return '[name].js'
          }
        }
      }
    },
    define: {
      'process.env.CLOUD_SYNC_BASE_URL_DEV': JSON.stringify(
        process.env.CLOUD_SYNC_BASE_URL_DEV || ''
      ),
      'process.env.CLOUD_SYNC_BASE_URL_PROD': JSON.stringify(
        process.env.CLOUD_SYNC_BASE_URL_PROD || ''
      ),
      'process.env.CLOUD_SYNC_DISCOVERY_URL': JSON.stringify(
        process.env.CLOUD_SYNC_DISCOVERY_URL ||
          'https://raw.githubusercontent.com/coderDJing/Track-Studio/main/server.json'
      ),
      'process.env.CLOUD_SYNC_API_SECRET_KEY': JSON.stringify(
        process.env.CLOUD_SYNC_API_SECRET_KEY || ''
      ),
      'process.env.FRKB_LASTFM_API_KEY': JSON.stringify(defaultLastFmApiKey),
      'process.env.FRKB_ACOUSTID_APP_KEY': JSON.stringify(defaultAcoustIdAppKey)
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    },
    define: {
      'process.env.CLOUD_SYNC_BASE_URL_DEV': JSON.stringify(
        process.env.CLOUD_SYNC_BASE_URL_DEV || ''
      ),
      'process.env.CLOUD_SYNC_BASE_URL_PROD': JSON.stringify(
        process.env.CLOUD_SYNC_BASE_URL_PROD || ''
      ),
      'process.env.CLOUD_SYNC_DISCOVERY_URL': JSON.stringify(
        process.env.CLOUD_SYNC_DISCOVERY_URL ||
          'https://raw.githubusercontent.com/coderDJing/Track-Studio/main/server.json'
      ),
      'process.env.CLOUD_SYNC_API_SECRET_KEY': JSON.stringify(
        process.env.CLOUD_SYNC_API_SECRET_KEY || ''
      )
    }
  },
  renderer: {
    server: rendererServer,
    css: {
      preprocessorOptions: {
        scss: {}
      }
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [inlineWasmPlugin(), vue()],
    build: {
      // AudioWorklet.addModule() 在打包页的 CSP（script-src 'self' 'unsafe-eval'）下
      // 无法加载 data: / blob: URL，而 <4KB 的 worklet 默认会被内联成 base64 data URL。
      // 所以 worklet 一律发成同源独立文件，其余资源沿用默认策略。
      assetsInlineLimit: (filePath: string) => {
        if (/\.worklet\.js$/i.test(filePath.replace(/\\/g, '/'))) return false
        return undefined
      },
      rolldownOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/', 'index.html'),
          databaseInit: resolve(__dirname, 'src/renderer/', 'databaseInit.html'),
          whatsNew: resolve(__dirname, 'src/renderer/', 'whatsNew.html'),
          startup: resolve(__dirname, 'src/renderer/', 'startup.html'),
          mixtape: resolve(__dirname, 'src/renderer/', 'mixtape.html'),
          libraryRelocate: resolve(__dirname, 'src/renderer/', 'libraryRelocate.html'),
          miniPlayer: resolve(__dirname, 'src/renderer/', 'miniPlayer.html'),
          miniPlayerCover: resolve(__dirname, 'src/renderer/', 'miniPlayerCover.html'),
          miniPlayerOverlay: resolve(__dirname, 'src/renderer/', 'miniPlayerOverlay.html'),
          miniPlayerTooltip: resolve(__dirname, 'src/renderer/', 'miniPlayerTooltip.html')
        }
      }
    }
  }
})
