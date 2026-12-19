; Upgrade handling for Lesson Assistant.
;
; Keep a single installation per machine. If an older version was installed
; for all users, the new installer always replaces it instead of offering a
; per-user installation that electron-builder would not clean up. The chosen
; (including custom) installation directory is preserved and the old version
; is removed by the normal install section before files are copied.

!macro customInit
  ReadRegStr $0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != ""
    StrCpy $hasPerMachineInstallation "1"
    StrCpy $hasPerUserInstallation "0"
    !insertmacro setInstallModePerAllUsers
  ${EndIf}
!macroend

!macro customInstallMode
  ReadRegStr $0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != ""
    StrCpy $isForceMachineInstall "1"
  ${EndIf}
!macroend
