import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { build } from '../package.json'

const installer = readFileSync(new URL('./installer.nsh', import.meta.url), 'utf8')

function macro(name: string): string {
  const body = new RegExp('^!macro ' + name + '\\b([^]*?)^!macroend', 'm').exec(installer)?.[1]
  if (!body) throw new Error('Missing installer macro ' + name)
  return body
}

describe('Windows file associations', () => {
  const register = macro('TrackStudioRegisterOpenWith')
  const registerType = macro('TrackStudioRegisterOpenWithType')

  it('advertises the same formats as macOS without taking over defaults', () => {
    expect(build).not.toHaveProperty('fileAssociations')
    expect(build.win).not.toHaveProperty('fileAssociations')
    expect(build.mac.fileAssociations[0].rank).toBe('Alternate')
    const formats = [...register.matchAll(/TrackStudioRegisterOpenWithType "(\w+)"/g)]
    expect(formats.map((m) => m[1]).sort()).toEqual([...build.mac.fileAssociations[0].ext].sort())
    expect(registerType).toContain('\\SupportedTypes" ".${EXT}"')
    expect(installer).not.toMatch(/UserChoice|WriteReg\w+\s+\w+\s+"Software\\Classes\\\./i)
  })

  it('only clears machine defaults left by the two old installers', () => {
    expect(build.nsis.perMachine).toBe(true)
    expect(registerType).toContain('ReadRegStr $R0 HKLM "Software\\Classes\\.${EXT}" ""')
    expect(registerType.replace(/\s+/g, ' ')).toContain(
      [
        '${If} $R0 == "${TRACK_STUDIO_LEGACY_PROGID_NEW}"',
        '${OrIf} $R0 == "${TRACK_STUDIO_LEGACY_PROGID_OLD}"',
        'DeleteRegValue HKLM "Software\\Classes\\.${EXT}" ""',
        '${EndIf}'
      ].join(' ')
    )
  })

  it('keeps both historical choices resolvable through upgrades and path changes', () => {
    expect(installer).toContain('!define TRACK_STUDIO_LEGACY_PROGID_NEW "Track Studio Audio"')
    expect(installer).toContain('!define TRACK_STUDIO_LEGACY_PROGID_OLD "FRKB Audio"')
    for (const name of ['NEW', 'OLD']) {
      const progId = '${TRACK_STUDIO_LEGACY_PROGID_' + name + '}'
      expect(register).toContain('!insertmacro TrackStudioRegisterLegacyProgID "' + progId + '"')
      expect(macro('TrackStudioCleanupOpenWith')).toContain(
        'DeleteRegKey SHELL_CONTEXT "Software\\Classes\\' + progId + '"'
      )
    }
    expect(register).not.toContain('DeleteRegKey')
    expect(macro('TrackStudioRegisterLegacyProgID')).toContain(
      'TrackStudioRegisterOpenCommand "${PROGID}"'
    )
    expect(macro('TrackStudioRegisterOpenCommand')).toContain(
      '"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" "%1"'
    )
    expect(macro('customUnInstall')).toMatch(
      /\$\{IfNot\} \$\{isUpdated\}\s+!insertmacro TrackStudioCleanupOpenWith\s+\$\{EndIf\}/
    )
  })

  it('notifies Explorer after registering all handlers, independently of shortcut creation', () => {
    expect(macro('customInstall')).toContain('!insertmacro TrackStudioRegisterOpenWith')
    expect(register.indexOf('SHChangeNotify(i 0x08000000')).toBeGreaterThan(
      register.lastIndexOf('!insertmacro')
    )
  })
})
