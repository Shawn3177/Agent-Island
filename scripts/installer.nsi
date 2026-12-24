; The installer that people download, and that the island runs with /S to update itself. Built by scripts/release.mjs.
; Installs for the current user only: no administrator rights, always into the same folder, so the Codex skill can name the path.
; That folder has no space in its name: Codex can only remember "always allow" for a program path that needs no quotes.
Unicode true
!include MUI2.nsh
!include LogicLib.nsh

Name "${NAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\${FOLDER}"
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
ShowInstDetails nevershow
ShowUninstDetails nevershow
AutoCloseWindow true

VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "${NAME}"
VIAddVersionKey FileDescription "${NAME}"
VIAddVersionKey CompanyName "${NAME}"
VIAddVersionKey LegalCopyright ""
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"

!define MUI_ICON "${STAGE}\resources\app\assets\icon.ico"
!define MUI_UNICON "${STAGE}\resources\app\assets\icon.ico"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
; The first one is used when Windows is in neither language, like in the island itself.
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
LangString BUSY ${LANG_ENGLISH} "${NAME} is still running. Quit it from its tray icon, then try again."
LangString BUSY ${LANG_SIMPCHINESE} "灵动岛还开着。右键托盘图标退出它，再点重试。"
LangString FAILED ${LANG_ENGLISH} "${NAME} could not be installed: some files could not be written. Check that the disk is not full, then run this again."
LangString FAILED ${LANG_SIMPCHINESE} "没装成：有文件写不进去。看看磁盘是不是满了，再运行一次。"

!define APP "$INSTDIR\${NAME}.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${NAME}"

; Asks the running island to quit (it finishes changing hooks first) and waits until its program file can be replaced.
; Codex hooks and ask-gemini run the same program; they hold it too. $R0 is 1 when it is free.
!macro QUIT_ISLAND un
Function ${un}QuitIsland
  StrCpy $R0 1
  ${IfNot} ${FileExists} "${APP}"
    Return
  ${EndIf}
  again:
  ExecWait '"${APP}" --quit'
  StrCpy $R1 0
  ${Do}
    ClearErrors
    FileOpen $R2 "${APP}" a
    ${IfNot} ${Errors}
      FileClose $R2
      Return
    ${EndIf}
    Sleep 200
    IntOp $R1 $R1 + 1
  ${LoopUntil} $R1 > 150
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(BUSY)" /SD IDCANCEL IDRETRY again
  StrCpy $R0 0
FunctionEnd
!macroend
!insertmacro QUIT_ISLAND ""
!insertmacro QUIT_ISLAND "un."

; Renames the folder $R2 to $R3. Keeps trying for 10 seconds: a virus scanner may still be reading the files. $R0 is 1 when done.
Function MoveFolder
  StrCpy $R1 0
  ${Do}
    StrCpy $R0 1
    ClearErrors
    Rename $R2 $R3
    ${IfNot} ${Errors}
      Return
    ${EndIf}
    StrCpy $R0 0
    Sleep 200
    IntOp $R1 $R1 + 1
  ${LoopUntil} $R1 > 50
FunctionEnd

; Nothing was replaced: open the old one again, it says that the update did not install.
Function GiveUp
  RMDir /r "$INSTDIR.new"
  ${If} ${FileExists} "${APP}"
    Exec '"${APP}"'
  ${EndIf}
  SetErrorLevel 1
  Quit
FunctionEnd

Section
  ; Everything goes into a folder next to the old one first, then the two change places: never half old and half new.
  ; File only sets the error flag when it cannot write in a silent install; it does not stop.
  RMDir /r "$INSTDIR.new"
  ClearErrors
  SetOutPath "$INSTDIR.new"
  File /r "${STAGE}\*.*"
  WriteUninstaller "$INSTDIR.new\uninstall.exe"
  ${If} ${Errors}
    SetOutPath "$TEMP" ; a folder that is the current directory cannot be renamed or removed
    MessageBox MB_OK|MB_ICONSTOP "$(FAILED)" /SD IDOK
    Call GiveUp
  ${EndIf}
  SetOutPath "$TEMP"

  Call QuitIsland
  ${If} $R0 == 0
    Call GiveUp
  ${EndIf}
  RMDir /r "$INSTDIR.old"
  ${If} ${FileExists} "$INSTDIR\*.*"
    StrCpy $R2 "$INSTDIR"
    StrCpy $R3 "$INSTDIR.old"
    Call MoveFolder
    ${If} $R0 == 0
      MessageBox MB_OK|MB_ICONSTOP "$(FAILED)" /SD IDOK
      Call GiveUp
    ${EndIf}
  ${EndIf}
  StrCpy $R2 "$INSTDIR.new"
  StrCpy $R3 "$INSTDIR"
  Call MoveFolder
  ${If} $R0 == 0
    Rename "$INSTDIR.old" "$INSTDIR"
    MessageBox MB_OK|MB_ICONSTOP "$(FAILED)" /SD IDOK
    Call GiveUp
  ${EndIf}
  RMDir /r "$INSTDIR.old"
  SetOutPath "$INSTDIR"

  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "${APP}" "" "$INSTDIR\resources\app\assets\icon.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "${APP}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ; The shell keeps showing the previous icon until it is told that icons changed (SHCNE_ASSOCCHANGED).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  Exec '"${APP}"'
SectionEnd

Section Uninstall
  Call un.QuitIsland
  ${If} $R0 == 0
    SetErrorLevel 1
    Quit
  ${EndIf}

  ; Take the island's own hooks out of Claude Code and Codex; other hooks stay.
  System::Call 'kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
  nsExec::Exec '"${APP}" "$INSTDIR\resources\app\core\hooks.mjs" uninstall'
  Pop $R1
  nsExec::Exec '"${APP}" "$INSTDIR\resources\app\core\codexHooks.mjs" uninstall'
  Pop $R1

  Delete "$SMSTARTUP\${NAME}.lnk"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  ; Only what the installer put there, in case somebody chose a folder with other things in it.
  !include "${REMOVE_LIST}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
