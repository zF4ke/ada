; The silent NSIS wrapper extracts Ada and starts its custom Electron setup.
; The Electron setup stages and swaps the app without touching owner data.
!include "MUI2.nsh"
!include "LogicLib.nsh"

Name "Ada ${VERSION}"
OutFile "${OUT}\Ada-Setup-${VERSION}.exe"
Unicode True
RequestExecutionLevel user
SetCompressor /SOLID lzma
InstallDir "$LOCALAPPDATA\Ada\app"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${APPICON}"
SilentInstall silent

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Ada" Install
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\Ada"
  File /r "${SOURCE}\*.*"
  WriteUninstaller "$PLUGINSDIR\Ada\Uninstall.exe"
  ExecWait '"$PLUGINSDIR\Ada\Ada.exe" --ada-setup' $0
  SetErrorLevel $0
SectionEnd

Section "Uninstall"
  ; Only this version's application folder goes. Owner data in %LOCALAPPDATA%\Ada stays.
  Call un.CloseRunningAda
  IfFileExists "$INSTDIR\resources\server\node.exe" 0 serverStopped
  GetFullPathName $1 "$INSTDIR\.."
  ExecWait '"$INSTDIR\resources\server\node.exe" "$INSTDIR\resources\server\stop-server.cjs" "$1"' $0
  ${If} $0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Ada's server could not stop safely. Reopen Ada Server, stop it, then retry uninstalling. No files were removed."
    Abort "Ada's server is still running."
  ${EndIf}
  serverStopped:
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\Ada\Ada.lnk"
  Delete "$SMPROGRAMS\Ada\Ada Server.lnk"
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
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Ada is still running. Choose Quit desktop from its tray icon, then select Retry. Closing the window only hides it." IDCANCEL abort
      Goto loop
    ${EndIf}
    Return
  abort:
    Abort "Ada is still running. The installer made no changes."
!macroend

Function un.CloseRunningAda
  !insertmacro CloseRunningAdaBody
FunctionEnd
