import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'

export async function showLegacyEngineLibrary(version: string) {
  await confirm({
    title: t('library.enginePrimeLegacy'),
    content: [
      t('library.engineDjDatabaseVersion', { version }),
      t('library.enginePrimeLegacyHint')
    ],
    confirmShow: false
  })
}
