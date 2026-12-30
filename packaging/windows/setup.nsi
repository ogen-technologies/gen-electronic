Unicode true
RequestExecutionLevel user
SetCompressor /FINAL zlib
Name "Gen Electronic"
Icon "${PAYLOAD}\resources\icon.ico"
UninstallIcon "${PAYLOAD}\resources\icon.ico"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Gen Electronic"
ShowInstDetails show
ShowUninstDetails show
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\GenElectronic"
!define CLASS "GenElectronic.Project"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section
  SetShellVarContext current
  SetRegView 64
  SetOutPath "$INSTDIR"
  ClearErrors
  File /r "${PAYLOAD}\*"
  IfErrors 0 +2
    Abort "Impossible de copier les fichiers de Gen Electronic."
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Gen Electronic.lnk" "$INSTDIR\GenElectronic.exe" "" "$INSTDIR\resources\icon.ico"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "Gen Electronic"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$INSTDIR\resources\icon.ico"
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "Software\Classes\${CLASS}" "" "Projet Gen Electronic"
  WriteRegStr HKCU "Software\Classes\${CLASS}\DefaultIcon" "" "$INSTDIR\resources\icon.ico"
  WriteRegStr HKCU "Software\Classes\${CLASS}\shell\open\command" "" '$\"$INSTDIR\GenElectronic.exe$\" $\"%1$\"'
  WriteRegStr HKCU "Software\Classes\.genelec\OpenWithProgids" "${CLASS}" ""
  ReadRegStr $0 HKCU "Software\Classes\.genelec" ""
  StrCmp $0 "" 0 +2
    WriteRegStr HKCU "Software\Classes\.genelec" "" "${CLASS}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  DeleteRegKey HKCU "${APPKEY}"
  DeleteRegKey HKCU "Software\Classes\${CLASS}"
  ReadRegStr $0 HKCU "Software\Classes\.genelec" ""
  StrCmp $0 "${CLASS}" 0 +2
    DeleteRegValue HKCU "Software\Classes\.genelec" ""
  DeleteRegValue HKCU "Software\Classes\.genelec\OpenWithProgids" "${CLASS}"
  DeleteRegKey /ifempty HKCU "Software\Classes\.genelec\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Classes\.genelec"
  Delete "$SMPROGRAMS\Gen Electronic.lnk"
  !include "${UNINSTALL_FILES}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd
