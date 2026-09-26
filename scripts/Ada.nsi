; Ada per-user installer. Built by scripts/build-installer.mjs, which defines
; VERSION (package.json), SOURCE (release/Ada) and ICON (apps/desktop/assets/ada.ico).
; Per-user install under %LOCALAPPDATA%\Ada\app: no elevation, no admin rights.
; Owner data lives in %LOCALAPPDATA%\Ada itself and is never touched or removed.
!include "MUI2.nsh"
!include "LogicLib.nsh"

Name "Ada ${VERSION}"
OutFile "${OUT}\Ada-Setup-${VERSION}.exe"
Unicode True
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Ada\app"
Icon "${ICON}"
UninstallIcon "${ICON}"

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Ada.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Ada now"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Ada" Install
  ; Refuse to overwrite a running installation: locked files cannot be replaced.
  Call CloseRunningAda
  ; Stop a running server gracefully so its locked files can be replaced.
  ; Skipped on a fresh install. Uses the previous install's own Node runtime.
  File /oname=$PLUGINSDIR\stop-server.cjs "${STOPPER}"
  IfFileExists "$INSTDIR\resources\server\node.exe" stopserver skipstopper
  stopserver:
    nsExec::ExecToStack '"$INSTDIR\resources\server\node.exe" "$PLUGINSDIR\stop-server.cjs"'
    Pop $0
    Pop $1
    ${If} $0 != "0"
      MessageBox MB_OK|MB_ICONSTOP "Could not stop the running Ada server:$\r$\n$1$\r$\nClose Ada and run the installer again. No files were replaced."
      Abort
    ${EndIf}
  skipstopper:
  SetOutPath "$INSTDIR"
  File /r "${SOURCE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "DisplayName" "Ada ${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "DisplayIcon" "$INSTDIR\Ada.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "Publisher" "Ada"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "NoModify" "1"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada" "NoRepair" "1"
  CreateDirectory "$SMPROGRAMS\Ada"
  CreateShortcut "$SMPROGRAMS\Ada\Ada.lnk" "$INSTDIR\Ada.exe" "" "$INSTDIR\Ada.exe" 0
  CreateShortcut "$SMPROGRAMS\Ada\Uninstall Ada.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Ada.lnk" "$INSTDIR\Ada.exe" "" "$INSTDIR\Ada.exe" 0
SectionEnd

Section "Uninstall"
  ; Only this version's application folder goes. Owner data in %LOCALAPPDATA%\Ada stays.
  Call un.CloseRunningAda
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\Ada\Ada.lnk"
  Delete "$SMPROGRAMS\Ada\Uninstall Ada.lnk"
  RMDir "$SMPROGRAMS\Ada"
  Delete "$DESKTOP\Ada.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ada"
SectionEnd

!macro CloseRunningAdaBody
  loop:
    ClearErrors
    ExecWait '$SYSDIR\cmd.exe /C tasklist /FI "IMAGENAME eq Ada.exe" /NH | $SYSDIR\find.exe /I "Ada.exe" > NUL' $0
    ${If} $0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Ada is still running. Close its window first, then choose Retry. Its background server keeps your data safe and is adopted after the update." IDCANCEL abort
      Goto loop
    ${EndIf}
    Return
  abort:
    Abort "Ada is still running. The installer made no changes."
!macroend

Function CloseRunningAda
  !insertmacro CloseRunningAdaBody
FunctionEnd

Function un.CloseRunningAda
  !insertmacro CloseRunningAdaBody
FunctionEnd
