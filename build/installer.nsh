; Track Studio Windows installer integration.
;
; The electron-builder NSIS executable remains the signed installer and update
; payload. For interactive installs it runs the project-owned WPF frontend while
; keeping the stock NSIS wizard hidden. Silent/background updates bypass the
; frontend; explicit restart-to-update runs it in a dedicated update mode.

!include WinMessages.nsh
!include nsDialogs.nsh

!define TRACK_STUDIO_INSTALLER_UI "${__FILEDIR__}\..\dist\installer-ui\TrackStudioInstallerUi.exe"
!define TRACK_STUDIO_UNINSTALLER_FILENAME "Uninstall Track Studio.exe"

; “打开方式”注册只写 Applications\FRKB.exe 与 SupportedTypes / OpenWithProgids，
; 不写 Software\Classes\.<ext> 默认 ProgID，避免覆盖用户原有默认程序。
; 同时清理旧版 electron-builder fileAssociations 写入的默认值。
!define TRACK_STUDIO_LEGACY_PROGID_NEW "Track Studio Audio"
!define TRACK_STUDIO_LEGACY_PROGID_OLD "FRKB Audio"

!macro TrackStudioRegisterOpenWithType EXT
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\FRKB.exe\SupportedTypes" ".${EXT}" ""
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  StrCmp $R0 "${TRACK_STUDIO_LEGACY_PROGID_NEW}" 0 track_studio_keep_legacy_new_${EXT}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
track_studio_keep_legacy_new_${EXT}:
  StrCmp $R0 "${TRACK_STUDIO_LEGACY_PROGID_OLD}" 0 track_studio_keep_legacy_old_${EXT}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
track_studio_keep_legacy_old_${EXT}:
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${TRACK_STUDIO_LEGACY_PROGID_NEW}"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${TRACK_STUDIO_LEGACY_PROGID_OLD}"
!macroend

!macro TrackStudioCleanupOpenWithType EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\Applications\FRKB.exe\SupportedTypes" ".${EXT}"
  ReadRegStr $R0 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  StrCmp $R0 "${TRACK_STUDIO_LEGACY_PROGID_NEW}" 0 track_studio_cleanup_keep_new_${EXT}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
track_studio_cleanup_keep_new_${EXT}:
  StrCmp $R0 "${TRACK_STUDIO_LEGACY_PROGID_OLD}" 0 track_studio_cleanup_keep_old_${EXT}
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
track_studio_cleanup_keep_old_${EXT}:
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${TRACK_STUDIO_LEGACY_PROGID_NEW}"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${TRACK_STUDIO_LEGACY_PROGID_OLD}"
!macroend

!macro TrackStudioRegisterOpenWith
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\FRKB.exe" "FriendlyAppName" "Track Studio"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\FRKB.exe\DefaultIcon" "" "$INSTDIR\FRKB.exe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\FRKB.exe\shell\open\command" "" '"$INSTDIR\FRKB.exe" "%1"'
  !insertmacro TrackStudioRegisterOpenWithType "mp3"
  !insertmacro TrackStudioRegisterOpenWithType "wav"
  !insertmacro TrackStudioRegisterOpenWithType "flac"
  !insertmacro TrackStudioRegisterOpenWithType "aif"
  !insertmacro TrackStudioRegisterOpenWithType "aiff"
  !insertmacro TrackStudioRegisterOpenWithType "ogg"
  !insertmacro TrackStudioRegisterOpenWithType "opus"
  !insertmacro TrackStudioRegisterOpenWithType "aac"
  !insertmacro TrackStudioRegisterOpenWithType "m4a"
  !insertmacro TrackStudioRegisterOpenWithType "mp4"
  !insertmacro TrackStudioRegisterOpenWithType "wma"
  !insertmacro TrackStudioRegisterOpenWithType "ac3"
  !insertmacro TrackStudioRegisterOpenWithType "dts"
  !insertmacro TrackStudioRegisterOpenWithType "mka"
  !insertmacro TrackStudioRegisterOpenWithType "webm"
  !insertmacro TrackStudioRegisterOpenWithType "ape"
  !insertmacro TrackStudioRegisterOpenWithType "tak"
  !insertmacro TrackStudioRegisterOpenWithType "tta"
  !insertmacro TrackStudioRegisterOpenWithType "wv"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${TRACK_STUDIO_LEGACY_PROGID_NEW}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${TRACK_STUDIO_LEGACY_PROGID_OLD}"
!macroend

!macro TrackStudioCleanupOpenWith
  !insertmacro TrackStudioCleanupOpenWithType "mp3"
  !insertmacro TrackStudioCleanupOpenWithType "wav"
  !insertmacro TrackStudioCleanupOpenWithType "flac"
  !insertmacro TrackStudioCleanupOpenWithType "aif"
  !insertmacro TrackStudioCleanupOpenWithType "aiff"
  !insertmacro TrackStudioCleanupOpenWithType "ogg"
  !insertmacro TrackStudioCleanupOpenWithType "opus"
  !insertmacro TrackStudioCleanupOpenWithType "aac"
  !insertmacro TrackStudioCleanupOpenWithType "m4a"
  !insertmacro TrackStudioCleanupOpenWithType "mp4"
  !insertmacro TrackStudioCleanupOpenWithType "wma"
  !insertmacro TrackStudioCleanupOpenWithType "ac3"
  !insertmacro TrackStudioCleanupOpenWithType "dts"
  !insertmacro TrackStudioCleanupOpenWithType "mka"
  !insertmacro TrackStudioCleanupOpenWithType "webm"
  !insertmacro TrackStudioCleanupOpenWithType "ape"
  !insertmacro TrackStudioCleanupOpenWithType "tak"
  !insertmacro TrackStudioCleanupOpenWithType "tta"
  !insertmacro TrackStudioCleanupOpenWithType "wv"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\FRKB.exe"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${TRACK_STUDIO_LEGACY_PROGID_NEW}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${TRACK_STUDIO_LEGACY_PROGID_OLD}"
!macroend

!ifndef BUILD_UNINSTALLER
!define MUI_CUSTOMFUNCTION_GUIINIT TrackStudioGuiInit

Var TrackStudioIsChinese
Var TrackStudioNativeParked

!macro preInit
  !ifndef BUILD_UNINSTALLER
    IfSilent track_studio_preinit_done
    System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "${APP_GUID}")p.r0'
    StrCmp $0 0 track_studio_preinit_done
    System::Call 'kernel32::CloseHandle(p r0)'
    System::Call 'kernel32::GetUserDefaultUILanguage()i.r0'
    IntOp $0 $0 & 1023
    StrCpy $TrackStudioIsChinese "0"
    StrCmp $0 4 0 +2
    StrCpy $TrackStudioIsChinese "1"
    !insertmacro TrackStudioLocalizedString $4 \
      "另一个 Track Studio 安装程序仍在运行。请先关闭它，然后重试。" \
      "Another Track Studio installer is still running. Close it and try again."
    MessageBox MB_OK|MB_ICONEXCLAMATION|MB_TOPMOST "$4"
    SetErrorLevel 1618
    Abort
track_studio_preinit_done:
  !endif
!macroend

!macro TrackStudioLocalizedString OUTPUT CHINESE ENGLISH
  StrCpy ${OUTPUT} "${ENGLISH}"
  StrCmp $TrackStudioIsChinese "1" 0 +2
  StrCpy ${OUTPUT} "${CHINESE}"
!macroend

; Keep the executable name FRKB for application compatibility, but expose the
; product name in the file shown by Windows' uninstall elevation prompt.
!macro customHeader
  !ifdef UNINSTALL_FILENAME
    !undef UNINSTALL_FILENAME
  !endif
  !define UNINSTALL_FILENAME "${TRACK_STUDIO_UNINSTALLER_FILENAME}"
!macroend

Function TrackStudioGuiInit
  IfSilent track_studio_gui_done
  System::Call 'kernel32::GetUserDefaultUILanguage()i.r0'
  IntOp $0 $0 & 1023
  StrCpy $TrackStudioIsChinese "0"
  StrCmp $0 4 0 +2
  StrCpy $TrackStudioIsChinese "1"
  StrCpy $TrackStudioNativeParked "1"
  Call TrackStudioParkNativeWindow
track_studio_gui_done:
FunctionEnd

Function TrackStudioParkNativeWindow
  ; nsDialogs needs a live native parent for its page loop. Keep that window
  ; alive but remove it from the taskbar and park it outside the virtual desktop.
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20)i.r0'
  IntOp $0 $0 & -262145
  IntOp $0 $0 | 128
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r0)'
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i -32000, i -32000, i 0, i 0, i 21)'
  ShowWindow $HWNDPARENT 8
FunctionEnd

Function TrackStudioRestoreNativeWindow
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20)i.r0'
  IntOp $0 $0 & -129
  IntOp $0 $0 | 262144
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r0)'
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 120, i 120, i 0, i 0, i 21)'
  ShowWindow $HWNDPARENT 5
  BringToFront
FunctionEnd

!include FileFunc.nsh

Var TrackStudioInteractive
Var TrackStudioSessionFile
Var TrackStudioPage
Var TrackStudioFrontendMode
Var TrackStudioLastHeartbeat
Var TrackStudioNoHeartbeatTicks
Var TrackStudioUpdatePrepared
Var TrackStudioUpdateOriginalDir
Var TrackStudioUpdateStagingDir
Var TrackStudioUpdateBackupDir

; Persist installer-engine milestones outside $PLUGINSDIR, which NSIS removes
; after an unexpected exit. Keep these bounded milestones for future failures.
; The WPF frontend writes a separate UTF-8 log.
Function TrackStudioLog
  Exch $1
  Push $0
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  CreateDirectory "$LOCALAPPDATA\Track Studio"
  ClearErrors
  FileOpen $0 "$LOCALAPPDATA\Track Studio\installer-engine.log" a
  IfErrors track_studio_log_done
  ${GetTime} "" "L" $2 $3 $4 $5 $6 $7 $8
  FileSeek $0 0 END
  FileWrite $0 "$4-$3-$2T$6:$7:$8 [v${VERSION}] [engine] $1$\r$\n"
  FileClose $0
track_studio_log_done:
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $0
  Pop $1
FunctionEnd

Function TrackStudioBootstrapCreate
  IfSilent track_studio_bootstrap_skip

  Push "bootstrap start"
  Call TrackStudioLog

  StrCpy $TrackStudioInteractive "1"
  StrCpy $TrackStudioLastHeartbeat ""
  StrCpy $TrackStudioNoHeartbeatTicks 0
  InitPluginsDir
  StrCpy $TrackStudioSessionFile "$PLUGINSDIR\track-studio-installer.ini"
  StrCmp $TrackStudioUpdatePrepared "1" track_studio_keep_rollback_session
  Delete "$TrackStudioSessionFile"
track_studio_keep_rollback_session:
  WriteINIStr "$TrackStudioSessionFile" "engine" "state" "ready"

  ClearErrors
  SetOutPath "$PLUGINSDIR"
  IfErrors track_studio_bootstrap_error
  ClearErrors
  File /oname=TrackStudioInstallerUi.exe "${TRACK_STUDIO_INSTALLER_UI}"
  IfErrors track_studio_bootstrap_error

  nsDialogs::Create 1018
  Pop $TrackStudioPage
  StrCmp $TrackStudioPage "error" track_studio_bootstrap_error

  ClearErrors
  Exec '"$PLUGINSDIR\TrackStudioInstallerUi.exe" --session-file "$TrackStudioSessionFile" --install-dir "$INSTDIR" --version "${VERSION}" --mode "$TrackStudioFrontendMode" --estimated-size-kb "${APP_64_UNPACKED_SIZE}" --engine-window "$HWNDPARENT"'
  IfErrors track_studio_bootstrap_error

  Push "frontend launched mode=$TrackStudioFrontendMode"
  Call TrackStudioLog

  ${NSD_CreateTimer} TrackStudioPollBootstrap 180
  nsDialogs::Show
  Return

track_studio_bootstrap_error:
  Push "bootstrap failed"
  Call TrackStudioLog
  Call TrackStudioCancelUpdate
  Call TrackStudioRestoreNativeWindow
  !insertmacro TrackStudioLocalizedString $4 \
    "Track Studio 安装界面无法启动，请重新运行安装程序。" \
    "The Track Studio installer window could not start. Run the installer again."
  MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST "$4"
  SetErrorLevel 2
  Quit

track_studio_bootstrap_skip:
  Abort
FunctionEnd

Function TrackStudioPollBootstrap
  Call TrackStudioWatchFrontend
FunctionEnd

Function TrackStudioBootstrapLeave
  ReadINIStr $0 "$TrackStudioSessionFile" "frontend" "command"
  StrCmp $0 "cancel" track_studio_cancel_install
  StrCmp $0 "install" 0 track_studio_missing_path
  ReadINIStr $1 "$TrackStudioSessionFile" "frontend" "installPath"
  StrCmp $1 "" track_studio_missing_path
  StrCmp $TrackStudioUpdatePrepared "1" track_studio_keep_prepared_install_dir
  StrCpy $INSTDIR "$1"
track_studio_keep_prepared_install_dir:
  WriteINIStr "$TrackStudioSessionFile" "frontend" "command" ""
  WriteINIStr "$TrackStudioSessionFile" "engine" "state" "installing"
  Push "install page entered path=$INSTDIR"
  Call TrackStudioLog
  ${NSD_KillTimer} TrackStudioPollBootstrap
  Return

track_studio_missing_path:
  Push "frontend supplied no install path"
  Call TrackStudioLog
  WriteINIStr "$TrackStudioSessionFile" "engine" "state" "failed"
  !insertmacro TrackStudioLocalizedString $4 \
    "安装路径无效，请重新运行安装程序。" \
    "The install path is invalid. Run the installer again."
  WriteINIStr "$TrackStudioSessionFile" "engine" "message" "$4"
  Abort

track_studio_cancel_install:
  Push "frontend cancelled installation"
  Call TrackStudioLog
  ${NSD_KillTimer} TrackStudioPollBootstrap
  Call TrackStudioCancelUpdate
  SetErrorLevel 1223
  Quit
FunctionEnd

Function TrackStudioInstallPageShow
  StrCmp $TrackStudioInteractive "1" 0 track_studio_install_show_done
  Call TrackStudioParkNativeWindow
  WriteINIStr "$TrackStudioSessionFile" "engine" "state" "installing"
  Push "frontend requested extraction path=$INSTDIR"
  Call TrackStudioLog
  WriteINIStr "$TrackStudioSessionFile" "engine" "progressDirectory" "$PLUGINSDIR\7z-out"
  WriteINIStr "$TrackStudioSessionFile" "engine" "progress" "0"
track_studio_install_show_done:
FunctionEnd

!macro TrackStudioMoveUpdateDirectory SOURCE DESTINATION
  ; On NTFS an open file beneath the source directory can surface as access denied.
  StrCpy $2 12
  ${Do}
    System::Call 'kernel32::MoveFileW(w "${SOURCE}", w "${DESTINATION}")i.r0 ?e'
    Pop $1
    ${If} $0 != 0
      StrCpy $1 0
      ${ExitDo}
    ${EndIf}
    ${If} $1 != 5
    ${AndIf} $1 != 32
    ${AndIf} $1 != 33
      ${ExitDo}
    ${EndIf}
    IntOp $2 $2 - 1
    ${If} $2 > 0
      Sleep 250
    ${EndIf}
  ${LoopWhile} $2 > 0
  ${If} $1 != 0
    Push "update directory move failed source=${SOURCE} destination=${DESTINATION} win32=$1"
    Call TrackStudioLog
  ${EndIf}
!macroend

Function TrackStudioPrepareUpdate
  ; Keep $INSTDIR on the live installation until electron-builder checks for running processes.
  StrCpy $TrackStudioUpdateOriginalDir "$INSTDIR"
  StrCpy $TrackStudioUpdateStagingDir "$INSTDIR.__track-studio-update-stage"
  StrCpy $TrackStudioUpdateBackupDir "$INSTDIR.__track-studio-update-old"

  ; An interrupted installer may have moved the only installed copy to the backup.
  IfFileExists "$TrackStudioUpdateBackupDir\*.*" 0 track_studio_clear_stage
  IfFileExists "$TrackStudioUpdateOriginalDir\${PRODUCT_FILENAME}.exe" track_studio_clear_backup
  !insertmacro TrackStudioMoveUpdateDirectory "$TrackStudioUpdateBackupDir" "$TrackStudioUpdateOriginalDir"
  StrCmp $1 0 track_studio_clear_stage track_studio_prepare_failed

track_studio_clear_backup:
  ClearErrors
  RMDir /r "$TrackStudioUpdateBackupDir"
  IfErrors track_studio_prepare_failed

track_studio_clear_stage:
  IfFileExists "$TrackStudioUpdateStagingDir\*.*" 0 track_studio_create_stage
  ClearErrors
  RMDir /r "$TrackStudioUpdateStagingDir"
  IfErrors track_studio_prepare_failed
track_studio_create_stage:
  ClearErrors
  CreateDirectory "$TrackStudioUpdateStagingDir"
  IfErrors track_studio_prepare_failed
  StrCpy $TrackStudioUpdatePrepared "1"
  WriteINIStr "$TrackStudioSessionFile" "rollback" "installLocation" "$TrackStudioUpdateOriginalDir"
  WriteINIStr "$TrackStudioSessionFile" "rollback" "stagingLocation" "$TrackStudioUpdateStagingDir"
  WriteINIStr "$TrackStudioSessionFile" "rollback" "backupLocation" "$TrackStudioUpdateBackupDir"
  WriteINIStr "$TrackStudioSessionFile" "rollback" "executableName" "${PRODUCT_FILENAME}.exe"
  IfErrors track_studio_prepare_failed
  Return

track_studio_prepare_failed:
  Push "update staging preparation failed path=$INSTDIR"
  Call TrackStudioLog
  Call TrackStudioFailInstallation
FunctionEnd

Function TrackStudioCancelUpdate
  StrCmp $TrackStudioUpdatePrepared "1" 0 track_studio_cancel_update_done
  SetOutPath "$TEMP"
  IfFileExists "$TrackStudioUpdateBackupDir\${PRODUCT_FILENAME}.exe" 0 track_studio_remove_stage
  IfFileExists "$TrackStudioUpdateOriginalDir\*.*" track_studio_remove_stage
  !insertmacro TrackStudioMoveUpdateDirectory "$TrackStudioUpdateBackupDir" "$TrackStudioUpdateOriginalDir"
track_studio_remove_stage:
  IfFileExists "$TrackStudioUpdateStagingDir\*.*" 0 track_studio_cancel_update_done
  ClearErrors
  RMDir /r "$TrackStudioUpdateStagingDir"
  IfErrors 0 track_studio_cancel_update_done
  Push "update staging cleanup failed path=$TrackStudioUpdateStagingDir"
  Call TrackStudioLog
track_studio_cancel_update_done:
FunctionEnd

Function TrackStudioFailInstallation
  Call TrackStudioCancelUpdate
  StrCmp $TrackStudioFrontendMode "update" 0 track_studio_set_install_error
  IfFileExists "$TrackStudioUpdateOriginalDir\${PRODUCT_FILENAME}.exe" track_studio_set_rollback_message
  IfFileExists "$TrackStudioUpdateBackupDir\${PRODUCT_FILENAME}.exe" 0 track_studio_set_install_error
  !insertmacro TrackStudioLocalizedString $4 \
    "更新未完成，旧版本保留在 $TrackStudioUpdateBackupDir。请关闭占用文件的程序后重新运行更新。" \
    "The update could not finish. The previous version is in $TrackStudioUpdateBackupDir. Close any programs using the files and run the update again."
  Goto track_studio_show_install_error
track_studio_set_rollback_message:
  !insertmacro TrackStudioLocalizedString $4 \
    "更新未完成，旧版本已保留。" \
    "The update could not be completed. The previous version was kept."
  Goto track_studio_show_install_error
track_studio_set_install_error:
  !insertmacro TrackStudioLocalizedString $4 \
    "安装未能完成，请重新运行安装程序。" \
    "Installation could not finish. Run the installer again."
track_studio_show_install_error:
  WriteINIStr "$TrackStudioSessionFile" "engine" "message" "$4"
  MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST "$4" /SD IDOK
  WriteINIStr "$TrackStudioSessionFile" "engine" "state" "failed"
  SetErrorLevel 2
  Quit
FunctionEnd

Function TrackStudioFinishShow
  Push "installer reached finish page"
  Call TrackStudioLog
  Call TrackStudioParkNativeWindow
  WriteINIStr "$TrackStudioSessionFile" "engine" "progress" "100"
  WriteINIStr "$TrackStudioSessionFile" "engine" "state" "success"
  ${NSD_CreateTimer} TrackStudioPollFinish 180
FunctionEnd

Function TrackStudioPollFinish
  Call TrackStudioWatchFrontend
FunctionEnd

Function TrackStudioFinishLeave
  ${NSD_KillTimer} TrackStudioPollFinish
  ReadINIStr $0 "$TrackStudioSessionFile" "frontend" "launch"
  StrCmp $0 "1" 0 track_studio_finish_done
  Call TrackStudioStartApp

track_studio_finish_done:
  SetErrorLevel 0
FunctionEnd

Function TrackStudioWatchFrontend
  ReadINIStr $2 "$TrackStudioSessionFile" "frontend" "heartbeat"
  StrCmp $2 "" track_studio_frontend_stale
  StrCmp $2 $TrackStudioLastHeartbeat track_studio_frontend_stale
  StrCpy $TrackStudioLastHeartbeat $2
  StrCpy $TrackStudioNoHeartbeatTicks 0
  StrCmp $TrackStudioNativeParked "1" track_studio_frontend_watch_done
  ReadINIStr $3 "$TrackStudioSessionFile" "frontend" "state"
  StrCmp $3 "ready" 0 track_studio_frontend_watch_done
  StrCpy $TrackStudioNativeParked "1"
  Call TrackStudioParkNativeWindow
  Return

track_studio_frontend_stale:
  IntOp $TrackStudioNoHeartbeatTicks $TrackStudioNoHeartbeatTicks + 1
  IntCmp $TrackStudioNoHeartbeatTicks 60 track_studio_frontend_timeout track_studio_frontend_watch_done track_studio_frontend_timeout
track_studio_frontend_watch_done:
  Return

track_studio_frontend_timeout:
  Push "frontend heartbeat timed out"
  Call TrackStudioLog
  ${NSD_KillTimer} TrackStudioPollBootstrap
  ${NSD_KillTimer} TrackStudioPollFinish
  Call TrackStudioRestoreNativeWindow
  !insertmacro TrackStudioLocalizedString $4 \
    "Track Studio 安装界面已停止响应。请关闭当前安装程序后重试。" \
    "The Track Studio installer window stopped responding. Close this installer and try again."
  MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST "$4"
  SetErrorLevel 2
  Quit
FunctionEnd

Function .onInstFailed
  Push "installation failed path=$INSTDIR"
  Call TrackStudioLog
  Call TrackStudioCancelUpdate
FunctionEnd

!macro customWelcomePage
  Page custom TrackStudioBootstrapCreate TrackStudioBootstrapLeave
!macroend

!macro customInit
  Push "init started"
  Call TrackStudioLog
  ; Keep the existing directory for upgrades and use the product name for new installs.
  ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  StrCmp $0 "" 0 track_studio_install_dir_ready
  StrCpy $INSTDIR "$PROGRAMFILES\Track Studio"
track_studio_install_dir_ready:
  InitPluginsDir
  StrCpy $TrackStudioSessionFile "$PLUGINSDIR\track-studio-installer.ini"
  System::Call 'kernel32::GetUserDefaultUILanguage()i.r0'
  IntOp $0 $0 & 1023
  StrCpy $TrackStudioIsChinese "0"
  StrCmp $0 4 0 +2
  StrCpy $TrackStudioIsChinese "1"
  StrCpy $TrackStudioFrontendMode "install"
  ${If} ${isUpdated}
    StrCpy $TrackStudioFrontendMode "update"
    Call TrackStudioPrepareUpdate
  ${EndIf}
!macroend

Function TrackStudioCommitUpdate
  ; Release the installer's working-directory handle before moving either tree.
  SetOutPath "$TEMP"
  IfFileExists "$TrackStudioUpdateOriginalDir\*.*" 0 track_studio_promote_stage
  !insertmacro TrackStudioMoveUpdateDirectory "$TrackStudioUpdateOriginalDir" "$TrackStudioUpdateBackupDir"
  StrCmp $1 0 0 track_studio_commit_failed

track_studio_promote_stage:
  !insertmacro TrackStudioMoveUpdateDirectory "$TrackStudioUpdateStagingDir" "$TrackStudioUpdateOriginalDir"
  StrCmp $1 0 0 track_studio_commit_failed
  StrCpy $INSTDIR "$TrackStudioUpdateOriginalDir"
  SetOutPath "$INSTDIR"
  Return

track_studio_commit_failed:
  Call TrackStudioFailInstallation
FunctionEnd

!macro customInstallPayload
  StrCmp $TrackStudioUpdatePrepared "1" track_studio_extract_staged
  !insertmacro uninstallExistingVersions
  Goto track_studio_extract_payload

track_studio_extract_staged:
  StrCpy $INSTDIR "$TrackStudioUpdateStagingDir"

track_studio_extract_payload:
  !insertmacro installPayloadFiles
  IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 track_studio_payload_missing
  IfFileExists "$INSTDIR\${TRACK_STUDIO_UNINSTALLER_FILENAME}" track_studio_payload_ready
track_studio_payload_missing:
  Push "application or uninstaller missing after extraction path=$INSTDIR"
  Call TrackStudioLog
  Call TrackStudioFailInstallation

track_studio_payload_ready:
  StrCmp $TrackStudioUpdatePrepared "1" 0 track_studio_payload_done
  Call TrackStudioCommitUpdate
track_studio_payload_done:
!macroend

!macro customInstallShortcuts
  ${If} $TrackStudioUpdatePrepared == "1"
  ${OrIf} $keepShortcuts == "true"
    ; Rebuild any links an earlier installer pointed at its staging directory.
    StrCpy $keepShortcuts "false"
    ${If} $TrackStudioUpdatePrepared == "1"
    ${OrIf} ${FileExists} "$oldStartMenuLink"
    ${OrIf} ${FileExists} "$newStartMenuLink"
      !insertmacro addStartMenuLink $keepShortcuts
      ${If} $oldStartMenuLink != $newStartMenuLink
        Delete "$oldStartMenuLink"
      ${EndIf}
    ${EndIf}
    ${IfNot} ${isNoDesktopShortcut}
      ${If} ${FileExists} "$oldDesktopLink"
      ${OrIf} ${FileExists} "$newDesktopLink"
        !insertmacro addDesktopLink $keepShortcuts
        ${If} $oldDesktopLink != $newDesktopLink
          Delete "$oldDesktopLink"
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${Else}
    !insertmacro addStartMenuLink $keepShortcuts
    !insertmacro addDesktopLink $keepShortcuts
  ${EndIf}
!macroend

!macro customInstall
  ; Launch the installed executable even if a shell shortcut is missing or stale.
  StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !insertmacro TrackStudioRegisterOpenWith
  ${If} $TrackStudioUpdatePrepared == "1"
  ${AndIf} ${FileExists} "$TrackStudioUpdateBackupDir\*.*"
    ClearErrors
    RMDir /r "$TrackStudioUpdateBackupDir"
    ${If} ${Errors}
      Push "updated successfully but backup cleanup failed path=$TrackStudioUpdateBackupDir"
      Call TrackStudioLog
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW TrackStudioInstallPageShow
!macroend

!macro customFinishPage
  Function TrackStudioStartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    ${If} $0 != "ok"
    ${AndIf} $0 != "fallback"
      Push "launch after installation failed path=$launchLink result=$0"
      Call TrackStudioLog
      !insertmacro TrackStudioLocalizedString $4 \
        "Track Studio 已安装，但无法自动启动。请打开 $launchLink。" \
        "Track Studio is installed, but could not start automatically. Open $launchLink."
      MessageBox MB_OK|MB_ICONEXCLAMATION|MB_TOPMOST "$4" /SD IDOK
    ${EndIf}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_SHOW TrackStudioFinishShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE TrackStudioFinishLeave
  !insertmacro MUI_PAGE_FINISH
!macroend

!else
!include "${__FILEDIR__}\uninstaller-ui.nsh"
!endif

; Remove context-menu entries written at runtime. The extension registry keys
; themselves are retained.
!macro FrkbDeleteMenusForRoot ROOT BASE UNIQ
  Push $R0
  Push $R1
  DeleteRegKey ${ROOT} "${BASE}\*\shell\PlayWithFRKB"
  StrCpy $R1 0
frkb_loop_${UNIQ}:
  EnumRegKey $R0 ${ROOT} "${BASE}\SystemFileAssociations" $R1
  StrCmp $R0 "" frkb_done_${UNIQ}
  DeleteRegKey ${ROOT} "${BASE}\SystemFileAssociations\$R0\shell\PlayWithFRKB"
  IntOp $R1 $R1 + 1
  Goto frkb_loop_${UNIQ}
frkb_done_${UNIQ}:
  Pop $R1
  Pop $R0
!macroend

!macro FrkbDeleteMenusAllUsers
  Push $0
  Push $1
  StrCpy $1 0
loop_users:
  EnumRegKey $0 HKU "" $1
  StrCmp $0 "" done_users
  !insertmacro FrkbDeleteMenusForRoot HKU "$0\Software\Classes" hku
  IntOp $1 $1 + 1
  Goto loop_users
done_users:
  Pop $1
  Pop $0
!macroend

!macro customUnInstall
  !insertmacro TrackStudioCleanupOpenWith
  !insertmacro FrkbDeleteMenusForRoot HKCU "Software\Classes" hkcu
  !insertmacro FrkbDeleteMenusAllUsers
!macroend
