; EasyIdea's additions to electron-builder's NSIS installer and uninstaller: diagnostics logs, the
; upgrade and in-place reinstall handling, process cleanup, the ResearchClaw config backup, the .docx
; "Open with" entries and the prerequisite checks (processor and Visual C++ runtime).

!include LogicLib.nsh
!include x64.nsh
!include FileFunc.nsh

;--------------------------------------------------------------------------------------------------
; .docx "Open with EasyIdea" registration (Windows)
;
; Adds EasyIdea to the "Open with" list of .docx files and a "用 EasyIdea 打开" item to their
; right-click menu. It never writes HKCR\.docx (default), so Word/WPS stays the default app; on
; Windows 10/11 only the user can change the default (Settings or "Open with > Always").
; electron-builder's `fileAssociations` is deliberately not used for Windows: its APP_ASSOCIATE macro
; sets Software\Classes\.docx (default) to its ProgID, and its uninstall does not restore it.
;
; Every key lives under SHCTX\Software\Classes. electron-builder sets SHCTX (SetShellVarContext)
; before customInstall / customUnInstall run: HKLM for per-machine installs, HKCU for per-user ones.
; Only .docx is registered: the editor cannot open .doc.
;--------------------------------------------------------------------------------------------------
!define EASYIDEA_CLASSES_KEY "Software\Classes"
!define EASYIDEA_DOCX_PROGID "EasyIdea.Docx"
!define EASYIDEA_DOCX_VERB "EasyIdea.OpenDocx"
; SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, NULL, NULL): Explorer re-reads associations
!define EASYIDEA_NOTIFY_ASSOC_CHANGED "shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)"

; https://github.com/electron-userland/electron-builder/issues/1122
!ifndef BUILD_UNINSTALLER
  !include getProcessInfo.nsh

  !macro EASYIDEA_REGISTER_DOCX_OPEN_WITH
    Push $0
    Push $1
    Push $2
    Push $3

    StrCpy $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ; labels follow the Windows display language (primary LANGID 0x04 = Chinese)
    System::Call 'kernel32::GetUserDefaultUILanguage() i .r1'
    IntOp $1 $1 & 0x3FF
    ${If} $1 = 4
      StrCpy $2 "用 EasyIdea 打开"
      StrCpy $3 "Word 文档"
    ${Else}
      StrCpy $2 "Open with EasyIdea"
      StrCpy $3 "Word Document"
    ${EndIf}

    ; ProgID, referenced only from .docx\OpenWithProgids (never set as the .docx default)
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\${EASYIDEA_DOCX_PROGID}" "" "$3"
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\${EASYIDEA_DOCX_PROGID}\DefaultIcon" "" "$0,0"
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\${EASYIDEA_DOCX_PROGID}\shell\open\command" "" '"$0" "%1"'
    ; "Open with" list entry for .docx
    WriteRegNone SHCTX "${EASYIDEA_CLASSES_KEY}\.docx\OpenWithProgids" "${EASYIDEA_DOCX_PROGID}"
    ; app registration: display name, and the only type it offers itself for
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "${PRODUCT_NAME}"
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\Applications\${APP_EXECUTABLE_FILENAME}\DefaultIcon" "" "$0,0"
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$0" "%1"'
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".docx" ""
    ; right-click verb on every .docx, whatever its default app is
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\SystemFileAssociations\.docx\shell\${EASYIDEA_DOCX_VERB}" "" "$2"
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\SystemFileAssociations\.docx\shell\${EASYIDEA_DOCX_VERB}" "MUIVerb" "$2"
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\SystemFileAssociations\.docx\shell\${EASYIDEA_DOCX_VERB}" "Icon" "$0,0"
    WriteRegStr SHCTX "${EASYIDEA_CLASSES_KEY}\SystemFileAssociations\.docx\shell\${EASYIDEA_DOCX_VERB}\command" "" '"$0" "%1"'

    System::Call '${EASYIDEA_NOTIFY_ASSOC_CHANGED}'
    !insertmacro LOG_INSTALLER "Registered .docx Open-with entries (installMode=$installMode, label=$2)."

    Pop $3
    Pop $2
    Pop $1
    Pop $0
  !macroend

  !define EASYIDEA_UNINSTALL_REGISTRY_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}"

  Var pid
  Var installerDiagnosticLogPath
  Var installerDiagnosticLatestPath
  Var installerProcessSummaryPath
  Var installerProcessDetailPath
  Var installerPowerShellPath
  Var installerResearchClawBackupPath
  Var installerUpgradeTempPath
  Var installerPrepareInstallDirScriptPath
  Var installerUninstallLaunchFailed

  !macro customHeader
    ShowInstDetails show
    !ifdef BUILD_UNINSTALLER
      ShowUninstDetails show
    !endif
  !macroend

  Function AppendInstallerDiagnosticLine
    Exch $0
    Push $1

    StrCmp $installerDiagnosticLogPath "" append_done

    ClearErrors
    FileOpen $1 "$installerDiagnosticLogPath" a
    IfErrors append_done
    FileSeek $1 0 END
    FileWrite $1 "$0$\r$\n"
    FileClose $1

  append_done:
    Pop $1
    Pop $0
  FunctionEnd

  !macro LOG_INSTALLER MESSAGE
    DetailPrint "${MESSAGE}"
    Push "${MESSAGE}"
    Call AppendInstallerDiagnosticLine
  !macroend

  Function InitInstallerDiagnosticLog
    Push $0
    Push $1

    StrCpy $installerPowerShellPath "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $installerDiagnosticLatestPath "$TEMP\EasyIdea-installer-diagnostics.latest.txt"

    GetTempFileName $0 $TEMP
    Delete "$0"
    StrCpy $installerDiagnosticLogPath "$0.easyidea-installer.log"
    Delete "$installerDiagnosticLogPath"
    Delete "$installerDiagnosticLatestPath"

    FileOpen $1 "$installerDiagnosticLatestPath" w
    FileWrite $1 "$installerDiagnosticLogPath$\r$\n"
    FileClose $1

    Push "=== EasyIdea installer diagnostics ==="
    Call AppendInstallerDiagnosticLine
    Push "Latest pointer=$installerDiagnosticLatestPath"
    Call AppendInstallerDiagnosticLine
    Push "Session log=$installerDiagnosticLogPath"
    Call AppendInstallerDiagnosticLine
    Push "Version=${VERSION}"
    Call AppendInstallerDiagnosticLine
    Push "Installer EXE=$EXEPATH"
    Call AppendInstallerDiagnosticLine
    Push "Initial INSTDIR=$INSTDIR"
    Call AppendInstallerDiagnosticLine

    Pop $1
    Pop $0
  FunctionEnd

  Function ConfigureSameDriveUpgradeTemp
    Push $0
    Push $1
    Push $2

    StrCpy $installerUpgradeTempPath ""

    ${IfNot} ${FileExists} "$installerPowerShellPath"
      !insertmacro LOG_INSTALLER "PowerShell unavailable; cannot configure same-drive upgrade temp."
      Goto same_drive_temp_done
    ${EndIf}

    nsExec::ExecToStack `"$installerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -C "$$ErrorActionPreference='SilentlyContinue'; $$roots=@('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'); $$entries=@(); foreach($$root in $$roots){ if(Test-Path $$root){ $$entries += Get-ChildItem $$root | ForEach-Object { Get-ItemProperty $$_.PSPath } } }; $$entry=$$entries | Where-Object { $$_.DisplayName -eq 'EasyIdea' -or $$_.UninstallString -like '*EasyIdea*' } | Select-Object -First 1; if(-not $$entry){ exit 2 }; $$installPath=$$entry.InstallLocation; if([string]::IsNullOrWhiteSpace($$installPath) -and -not [string]::IsNullOrWhiteSpace($$entry.UninstallString)){ $$m=[regex]::Match($$entry.UninstallString, '^\"([^\"]+)\"'); if($$m.Success){ $$installPath=Split-Path -Parent $$m.Groups[1].Value } }; if([string]::IsNullOrWhiteSpace($$installPath)){ exit 3 }; $$resolved=(Resolve-Path -LiteralPath $$installPath -ErrorAction SilentlyContinue).Path; if([string]::IsNullOrWhiteSpace($$resolved)){ $$resolved=$$installPath }; $$installRoot=[IO.Path]::GetPathRoot($$resolved); $$currentTempRoot=[IO.Path]::GetPathRoot([IO.Path]::GetTempPath()); if([string]::Equals($$installRoot, $$currentTempRoot, [StringComparison]::OrdinalIgnoreCase)){ exit 4 }; $$candidate=Join-Path $$installRoot '.easyidea-installer-temp'; try { New-Item -ItemType Directory -Force -Path $$candidate | Out-Null } catch { exit 5 }; [Console]::Write($$candidate); exit 0"`
    Pop $0
    Pop $1

    !insertmacro LOG_INSTALLER "Same-drive upgrade temp detection exit code: $0"

    StrCmp $0 "0" 0 same_drive_temp_done
    StrCmp $1 "" same_drive_temp_done

    StrCpy $installerUpgradeTempPath "$1"
    System::Call 'Kernel32::SetEnvironmentVariable(w "TEMP", w "$installerUpgradeTempPath") i .r2'
    !insertmacro LOG_INSTALLER "Set child TEMP for old uninstaller: $installerUpgradeTempPath result=$2"
    System::Call 'Kernel32::SetEnvironmentVariable(w "TMP", w "$installerUpgradeTempPath") i .r2'
    !insertmacro LOG_INSTALLER "Set child TMP for old uninstaller: $installerUpgradeTempPath result=$2"

  same_drive_temp_done:
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function EnsurePrepareInstallDirScript
    StrCpy $installerPrepareInstallDirScriptPath "$PLUGINSDIR\prepare-install-dir.ps1"
    IfFileExists "$installerPrepareInstallDirScriptPath" prepare_install_dir_script_done

    SetOutPath $PLUGINSDIR
    File /oname=prepare-install-dir.ps1 "${BUILD_RESOURCES_DIR}\prepare-install-dir.ps1"

  prepare_install_dir_script_done:
  FunctionEnd

  Function PrepareInstallDirectoryBeforeExtraction
    Push $0
    Push $1
    Push $2

    Call EnsurePrepareInstallDirScript

    ${IfNot} ${FileExists} "$installerPowerShellPath"
      !insertmacro LOG_INSTALLER "PowerShell unavailable; skipping install directory preflight."
      Goto prepare_install_dir_done
    ${EndIf}

    !insertmacro LOG_INSTALLER "Preparing install directory before extraction: $INSTDIR"
    nsExec::ExecToStack `"$installerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -File "$installerPrepareInstallDirScriptPath" -InstallRoot "$INSTDIR" -Version "${VERSION}" -LogPath "$installerDiagnosticLogPath"`
    Pop $0
    Pop $1

    !insertmacro LOG_INSTALLER "Prepare install directory exit code: $0"
    !insertmacro LOG_INSTALLER "Prepare install directory selected path: $1"

    StrCmp $0 "0" 0 prepare_install_dir_done
    StrCmp $1 "" prepare_install_dir_done
    StrCmp $1 "SAME" prepare_install_dir_done

    ; The script reports a fallback root as an ASCII suffix of $INSTDIR, so a non-ASCII install path
    ; never has to survive the console code page round trip.
    StrCpy $2 $1 7
    ${If} $2 == "SUFFIX:"
      StrCpy $2 $1 "" 7
      StrCpy $INSTDIR "$INSTDIR$2"
    ${Else}
      StrCpy $INSTDIR "$1"
    ${EndIf}
    SetOutPath "$INSTDIR"
    !insertmacro LOG_INSTALLER "Prepared install directory in use: $INSTDIR"

  prepare_install_dir_done:
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function BackupResearchClawConfig
    Push $0

    StrCpy $installerResearchClawBackupPath "$PLUGINSDIR\researchclaw-config-backup.json"
    Delete "$installerResearchClawBackupPath"

    ${If} ${FileExists} "$installerPowerShellPath"
      nsExec::Exec `"$installerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -C "$$backupPath='$installerResearchClawBackupPath'; $$sources=@('$APPDATA\EasyIdea\config.json', '$APPDATA\easyidea\config.json'); foreach($$source in $$sources){ if(-not (Test-Path $$source)){ continue }; try { $$parsed = ConvertFrom-Json (Get-Content -LiteralPath $$source -Raw -ErrorAction Stop) } catch { continue }; if(-not $$parsed){ continue }; $$backup=[ordered]@{}; if($$parsed.PSObject.Properties.Name -contains 'researchClaw'){ $$backup['researchClaw']=$$parsed.researchClaw }; foreach($$prop in $$parsed.PSObject.Properties){ if($$prop.Name -like 'researchClaw.channels*' -or $$prop.Name -eq 'researchClaw.remoteConversationSessions'){ $$backup[$$prop.Name]=$$prop.Value } }; if($$backup.Count -gt 0){ $$backup | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $$backupPath -Encoding UTF8; break } }; if(Test-Path $$backupPath){ exit 0 } else { exit 2 }"`
      Pop $0
      !insertmacro LOG_INSTALLER "ResearchClaw config backup exit code: $0"
    ${Else}
      !insertmacro LOG_INSTALLER "PowerShell unavailable; skipping ResearchClaw config backup."
    ${EndIf}

    Pop $0
  FunctionEnd

  Function RestoreResearchClawConfig
    Push $0

    ${IfNot} ${FileExists} "$installerResearchClawBackupPath"
      !insertmacro LOG_INSTALLER "No ResearchClaw config backup found; skipping restore."
      Goto rc_restore_done
    ${EndIf}

    ${If} ${FileExists} "$installerPowerShellPath"
      nsExec::Exec `"$installerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -C "$$backupPath='$installerResearchClawBackupPath'; if(-not (Test-Path $$backupPath)){ exit 0 }; $$backupData = ConvertFrom-Json (Get-Content -LiteralPath $$backupPath -Raw -ErrorAction Stop); $$targets=@('$APPDATA\EasyIdea\config.json', '$APPDATA\easyidea\config.json'); foreach($$target in $$targets){ $$dir = Split-Path -Parent $$target; New-Item -ItemType Directory -Force -Path $$dir | Out-Null; $$currentHash = @{}; if(Test-Path $$target){ try { $$current = ConvertFrom-Json (Get-Content -LiteralPath $$target -Raw -ErrorAction Stop) } catch { $$current = $$null }; if($$current){ foreach($$prop in $$current.PSObject.Properties){ $$currentHash[$$prop.Name] = $$prop.Value } } }; $$backupProps=@($$backupData.PSObject.Properties); if($$backupProps.Name -contains 'researchClaw'){ foreach($$prop in $$backupProps){ $$currentHash[$$prop.Name] = $$prop.Value } } else { $$currentHash['researchClaw'] = $$backupData }; $$currentHash | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $$target -Encoding UTF8 }"`
      Pop $0
      !insertmacro LOG_INSTALLER "ResearchClaw config restore exit code: $0"
    ${Else}
      !insertmacro LOG_INSTALLER "PowerShell unavailable; skipping ResearchClaw config restore."
    ${EndIf}

  rc_restore_done:
    Pop $0
  FunctionEnd

  Function CaptureEasyIdeaProcessSnapshot
    Exch $0
    Push $1
    Push $2

    StrCpy $installerProcessSummaryPath "$PLUGINSDIR\easyidea-process-summary.txt"
    StrCpy $installerProcessDetailPath "$PLUGINSDIR\easyidea-process-detail.txt"
    Delete "$installerProcessSummaryPath"
    Delete "$installerProcessDetailPath"

    !insertmacro LOG_INSTALLER "Collecting process snapshot [$0]"

    IfFileExists "$installerPowerShellPath" 0 snapshot_no_powershell
      nsExec::Exec `"$installerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -C "$$stage='$0'; $$installRoot='$INSTDIR'; $$summaryPath='$installerProcessSummaryPath'; $$detailPath='$installerProcessDetailPath'; $$excluded=New-Object 'System.Collections.Generic.HashSet[int]'; function Add-ExcludedAncestors([int]$$processId){ $$current=$$processId; while($$current){ try { $$proc=Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $$current) -ErrorAction Stop } catch { break }; if($$proc.Name -ine 'EasyIdea.exe'){ [void]$$excluded.Add([int]$$proc.ProcessId) }; $$parent=[int]$$proc.ParentProcessId; if($$parent -le 0 -or $$parent -eq $$current -or $$excluded.Contains($$parent)){ break }; $$current=$$parent } }; Add-ExcludedAncestors $$PID; $$targets = @(Get-CimInstance -ClassName Win32_Process | ? { $$proc=$$_; if($$excluded.Contains([int]$$proc.ProcessId)){ $$false } else { ($$proc.ExecutablePath -and $$proc.ExecutablePath.StartsWith($$installRoot, [System.StringComparison]::CurrentCultureIgnoreCase)) -or ($$proc.CommandLine -and $$proc.CommandLine.IndexOf($$installRoot, [System.StringComparison]::CurrentCultureIgnoreCase) -ge 0) } }); if ($$targets.Count -eq 0) { Set-Content -LiteralPath $$summaryPath -Encoding UTF8 -Value 'NO_MATCHING_PROCESSES'; Set-Content -LiteralPath $$detailPath -Encoding UTF8 -Value 'NO_MATCHING_PROCESSES' } else { $$lines=$$targets | Sort-Object ProcessId -Unique | ForEach-Object { 'PID=' + $$_.ProcessId + ' Name=' + $$_.Name + ' Parent=' + $$_.ParentProcessId + ' Exe=' + $$_.ExecutablePath }; $$lines | Set-Content -LiteralPath $$summaryPath -Encoding UTF8; $$lines | Set-Content -LiteralPath $$detailPath -Encoding UTF8 }"`
      Pop $1
      !insertmacro LOG_INSTALLER "Process snapshot command exit code: $1"
      Goto snapshot_after_exec

    snapshot_no_powershell:
      !insertmacro LOG_INSTALLER "PowerShell unavailable; skipping detailed process snapshot."
      Goto snapshot_done

    snapshot_after_exec:

    !insertmacro LOG_INSTALLER "--- process snapshot [$0] ---"

    ClearErrors
    FileOpen $1 "$installerProcessDetailPath" r
    IfErrors snapshot_done

    snapshot_read_loop:
      ClearErrors
      FileRead $1 $2
      IfErrors snapshot_close
      StrCpy $2 $2 -2
      StrCmp $2 "" snapshot_read_loop
      DetailPrint "$2"
      Push "$2"
      Call AppendInstallerDiagnosticLine
      Goto snapshot_read_loop

    snapshot_close:
      FileClose $1

  snapshot_done:
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  !macro KILL_EASYIDEA_RESIDUAL_PROCESSES
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4

    ${GetProcessInfo} 0 $pid $1 $2 $3 $4

    ${If} ${FileExists} "$installerPowerShellPath"
      nsExec::Exec `"$installerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -C "$$ErrorActionPreference='SilentlyContinue'; $$selfPid=[int]'$pid'; $$installKey='${INSTALL_REGISTRY_KEY}'; $$excluded=New-Object 'System.Collections.Generic.HashSet[int]'; function Add-ExcludedAncestors([int]$$processId){ $$current=$$processId; while($$current){ try { $$proc=Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $$current) -ErrorAction Stop } catch { break }; if($$proc.Name -ine 'EasyIdea.exe'){ [void]$$excluded.Add([int]$$proc.ProcessId) }; $$parent=[int]$$proc.ParentProcessId; if($$parent -le 0 -or $$parent -eq $$current -or $$excluded.Contains($$parent)){ break }; $$current=$$parent } }; Add-ExcludedAncestors $$PID; Add-ExcludedAncestors $$selfPid; $$roots=@('$INSTDIR'); foreach($$hive in @('HKEY_LOCAL_MACHINE','HKEY_CURRENT_USER')){ $$regPath='Registry::' + $$hive + '\' + $$installKey; $$location=(Get-ItemProperty -Path $$regPath -Name InstallLocation -ErrorAction SilentlyContinue).InstallLocation; if(-not [string]::IsNullOrWhiteSpace($$location)){ $$roots += $$location } }; $$roots=@($$roots | ? { -not [string]::IsNullOrWhiteSpace($$_) } | Select-Object -Unique); $$targets = @(Get-CimInstance -ClassName Win32_Process | ? { $$proc=$$_; if($$excluded.Contains([int]$$proc.ProcessId)){ $$false } else { $$matchesRoot=$$false; foreach($$root in $$roots){ if(($$proc.ExecutablePath -and $$proc.ExecutablePath.StartsWith($$root, [System.StringComparison]::CurrentCultureIgnoreCase)) -or ($$proc.CommandLine -and $$proc.CommandLine.IndexOf($$root, [System.StringComparison]::CurrentCultureIgnoreCase) -ge 0)){ $$matchesRoot=$$true; break } }; $$matchesRoot } }); foreach ($$proc in ($$targets | Sort-Object -Property ProcessId -Descending -Unique)) { & "$$env:SystemRoot\System32\taskkill.exe" /PID $$proc.ProcessId /F *> $$null }; exit 0"`
      Pop $0
      !insertmacro LOG_INSTALLER "Residual cleanup command exit code: $0"
    ${Else}
      !ifdef INSTALL_MODE_PER_ALL_USERS
        nsExec::Exec `taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $pid"`
      !else
        nsExec::Exec `taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $pid" /FI "USERNAME eq %USERNAME%"`
      !endif
      Pop $0
      !insertmacro LOG_INSTALLER "Fallback residual cleanup exit code: $0"
    ${EndIf}

    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  !macroend

  !macro FIND_EASYIDEA_LOCKING_PROCESSES RETURN_VAR
    ${If} ${FileExists} "$installerPowerShellPath"
      ${GetProcessInfo} 0 $pid $1 $2 $3 $4
      nsExec::Exec `"$installerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -C "$$ErrorActionPreference='SilentlyContinue'; $$selfPid=[int]'$pid'; $$installKey='${INSTALL_REGISTRY_KEY}'; $$excluded=New-Object 'System.Collections.Generic.HashSet[int]'; function Add-ExcludedAncestors([int]$$processId){ $$current=$$processId; while($$current){ try { $$proc=Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $$current) -ErrorAction Stop } catch { break }; if($$proc.Name -ine 'EasyIdea.exe'){ [void]$$excluded.Add([int]$$proc.ProcessId) }; $$parent=[int]$$proc.ParentProcessId; if($$parent -le 0 -or $$parent -eq $$current -or $$excluded.Contains($$parent)){ break }; $$current=$$parent } }; Add-ExcludedAncestors $$PID; Add-ExcludedAncestors $$selfPid; $$roots=@('$INSTDIR'); foreach($$hive in @('HKEY_LOCAL_MACHINE','HKEY_CURRENT_USER')){ $$regPath='Registry::' + $$hive + '\' + $$installKey; $$location=(Get-ItemProperty -Path $$regPath -Name InstallLocation -ErrorAction SilentlyContinue).InstallLocation; if(-not [string]::IsNullOrWhiteSpace($$location)){ $$roots += $$location } }; $$roots=@($$roots | ? { -not [string]::IsNullOrWhiteSpace($$_) } | Select-Object -Unique); $$targets=@(Get-CimInstance -ClassName Win32_Process | ? { $$proc=$$_; if($$excluded.Contains([int]$$proc.ProcessId)){ $$false } else { $$matchesRoot=$$false; foreach($$root in $$roots){ if(($$proc.ExecutablePath -and $$proc.ExecutablePath.StartsWith($$root, [System.StringComparison]::CurrentCultureIgnoreCase)) -or ($$proc.CommandLine -and $$proc.CommandLine.IndexOf($$root, [System.StringComparison]::CurrentCultureIgnoreCase) -ge 0)){ $$matchesRoot=$$true; break } }; $$matchesRoot } }); if($$targets.Count -gt 0){ exit 0 } else { exit 1 }"`
      Pop ${RETURN_VAR}
      !insertmacro LOG_INSTALLER "Locking process probe exit code: ${RETURN_VAR}"
    ${Else}
      !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" ${RETURN_VAR}
      !insertmacro LOG_INSTALLER "Fallback locking process probe exit code: ${RETURN_VAR}"
    ${EndIf}
  !macroend

  Function DisableOldUninstallerForUpdate
    Push $0

    !insertmacro LOG_INSTALLER "Disabling old uninstaller handoff for updater install."

    ReadRegStr $0 HKLM "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "UninstallString"
    ${If} $0 != ""
      WriteRegStr HKLM "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "EasyIdeaPreviousUninstallString" "$0"
      DeleteRegValue HKLM "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "UninstallString"
      !insertmacro LOG_INSTALLER "Cleared HKLM old UninstallString for updater install."
    ${EndIf}

    ReadRegStr $0 HKLM "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
    ${If} $0 != ""
      WriteRegStr HKLM "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "EasyIdeaPreviousQuietUninstallString" "$0"
      DeleteRegValue HKLM "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
      !insertmacro LOG_INSTALLER "Cleared HKLM old QuietUninstallString for updater install."
    ${EndIf}

    ReadRegStr $0 HKCU "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "UninstallString"
    ${If} $0 != ""
      WriteRegStr HKCU "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "EasyIdeaPreviousUninstallString" "$0"
      DeleteRegValue HKCU "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "UninstallString"
      !insertmacro LOG_INSTALLER "Cleared HKCU old UninstallString for updater install."
    ${EndIf}

    ReadRegStr $0 HKCU "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
    ${If} $0 != ""
      WriteRegStr HKCU "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "EasyIdeaPreviousQuietUninstallString" "$0"
      DeleteRegValue HKCU "${EASYIDEA_UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
      !insertmacro LOG_INSTALLER "Cleared HKCU old QuietUninstallString for updater install."
    ${EndIf}

    !ifdef UNINSTALL_REGISTRY_KEY_2
      ReadRegStr $0 HKLM "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
      ${If} $0 != ""
        WriteRegStr HKLM "${UNINSTALL_REGISTRY_KEY_2}" "EasyIdeaPreviousUninstallString" "$0"
        DeleteRegValue HKLM "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
        !insertmacro LOG_INSTALLER "Cleared HKLM secondary old UninstallString for updater install."
      ${EndIf}

      ReadRegStr $0 HKCU "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
      ${If} $0 != ""
        WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY_2}" "EasyIdeaPreviousUninstallString" "$0"
        DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
        !insertmacro LOG_INSTALLER "Cleared HKCU secondary old UninstallString for updater install."
      ${EndIf}
    !endif

    Pop $0
  FunctionEnd

  ; A manual install over an existing install in the same directory takes the same route as an in-app
  ; update. The old version's uninstaller moves every file (~15k, mostly the OpenCode runtime) into a temp
  ; folder and, when antivirus still holds any of them after its retries, reports "cannot be closed" even
  ; though EasyIdea is not running; PrepareInstallDirectoryBeforeExtraction replaces the folder instead.
  ; An install into a different directory keeps the old uninstaller so the previous folder is removed.
  Function DisableOldUninstallerForInPlaceReinstall
    Push $0
    Push $1

    ; electron-builder's INSTALL_REGISTRY_KEY ("Software\${APP_GUID}") is not defined yet when this file is included
    ReadRegStr $0 HKLM "Software\${APP_GUID}" "InstallLocation"
    ${If} $0 == ""
      ReadRegStr $0 HKCU "Software\${APP_GUID}" "InstallLocation"
    ${EndIf}
    StrCpy $1 $0 1 -1
    ${If} $1 == "\"
      StrCpy $0 $0 -1
    ${EndIf}

    ${If} $0 == ""
      !insertmacro LOG_INSTALLER "No existing install location recorded; keeping the default uninstall flow."
    ${ElseIf} $0 == $INSTDIR
      !insertmacro LOG_INSTALLER "Existing install is in the target directory; replacing it in place."
      Call DisableOldUninstallerForUpdate
    ${Else}
      !insertmacro LOG_INSTALLER "Existing install location differs from target; keeping the old uninstaller: $0"
    ${EndIf}

    ClearErrors
    Pop $1
    Pop $0
  FunctionEnd

  !macro customCheckAppRunning
    !insertmacro IS_POWERSHELL_AVAILABLE
    SetDetailsPrint both
    !insertmacro LOG_INSTALLER "Diagnostics log file: $installerDiagnosticLogPath"
    Push "before-app-running-check"
    Call CaptureEasyIdeaProcessSnapshot
    ; In-app updates and silent installs clear EasyIdea's processes straight away. An interactive install
    ; first asks whether to close a running EasyIdea (the appRunning prompt below; Cancel quits the installer).
    ${If} ${isUpdated}
    ${OrIf} ${Silent}
      !insertmacro LOG_INSTALLER "Running pre-uninstall residual cleanup pass."
      !insertmacro KILL_EASYIDEA_RESIDUAL_PROCESSES
      Sleep 1000
      Push "after-pre-uninstall-cleanup"
      Call CaptureEasyIdeaProcessSnapshot
    ${EndIf}

    ${GetProcessInfo} 0 $pid $1 $2 $3 $4
    ${if} $3 != "${APP_EXECUTABLE_FILENAME}"
      ${if} ${isUpdated}
        !insertmacro LOG_INSTALLER "Checking for lingering ${PRODUCT_NAME} processes before update."
        !insertmacro KILL_EASYIDEA_RESIDUAL_PROCESSES
        Sleep 1000
        Push "after-initial-update-cleanup"
        Call CaptureEasyIdeaProcessSnapshot
      ${endIf}

      !insertmacro FIND_EASYIDEA_LOCKING_PROCESSES $R0
      ${if} $R0 == 0
        ${if} ${isUpdated}
          Sleep 1000
          Goto doStopProcess
        ${endIf}
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK doStopProcess
        Quit

        doStopProcess:

        !insertmacro LOG_INSTALLER "$(appClosing)"
        !insertmacro KILL_EASYIDEA_RESIDUAL_PROCESSES
        Sleep 500
        Push "after-doStopProcess"
        Call CaptureEasyIdeaProcessSnapshot

        StrCpy $R1 0

        loop:
          IntOp $R1 $R1 + 1

          !insertmacro FIND_EASYIDEA_LOCKING_PROCESSES $R0
          ${if} $R0 == 0
            !insertmacro LOG_INSTALLER "Detected lingering ${PRODUCT_NAME} process, forcing cleanup pass $R1."
            !insertmacro KILL_EASYIDEA_RESIDUAL_PROCESSES
            Sleep 1500
            Push "after-cleanup-pass-$R1"
            Call CaptureEasyIdeaProcessSnapshot
            !insertmacro FIND_EASYIDEA_LOCKING_PROCESSES $R0
            ${if} $R0 == 0
              !insertmacro LOG_INSTALLER "Waiting for ${PRODUCT_NAME} to close."
              Sleep 1500
            ${else}
              Goto not_running
            ${endIf}
          ${else}
            Goto not_running
          ${endIf}

          ${if} $R1 > 2
            MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY loop
            Quit
          ${else}
            Goto loop
          ${endIf}
        not_running:
      ${endIf}
    ${endIf}

    ${if} ${isUpdated}
      !insertmacro LOG_INSTALLER "Waiting for ${PRODUCT_NAME} background handles to be released."
      Sleep 4000

      StrCpy $R6 0
      lingering_cleanup_loop:
        IntOp $R6 $R6 + 1
        !insertmacro FIND_EASYIDEA_LOCKING_PROCESSES $R0
        ${if} $R0 != 0
          Goto lingering_cleanup_done
        ${endif}

        !insertmacro LOG_INSTALLER "Detected lingering ${PRODUCT_NAME} process after initial shutdown, forcing another cleanup pass."
        !insertmacro KILL_EASYIDEA_RESIDUAL_PROCESSES
        Sleep 2000
        Push "post-shutdown-cleanup-pass-$R6"
        Call CaptureEasyIdeaProcessSnapshot

        ${if} $R6 < 4
          Goto lingering_cleanup_loop
        ${endif}

      lingering_cleanup_done:
      Push "final-post-shutdown-state"
      Call CaptureEasyIdeaProcessSnapshot
      Sleep 2000
      Call DisableOldUninstallerForUpdate
    ${else}
      Call DisableOldUninstallerForInPlaceReinstall
    ${endif}
  !macroend

  !macro EASYIDEA_HANDLE_UNINSTALL_RESULT
    ; Read the launch-error flag before logging/snapshots can touch it. This used to be a relative
    ; "IfErrors 0 +4" further down, but LOG_INSTALLER expands to several instructions, so the jump landed
    ; on the Return and PrepareInstallDirectoryBeforeExtraction never ran: updates were extracted on top
    ; of the old files, leaving stale runtime files behind and failing on any file that was still locked.
    ${if} ${Errors}
      StrCpy $installerUninstallLaunchFailed "1"
    ${else}
      StrCpy $installerUninstallLaunchFailed "0"
    ${endif}

    SetDetailsPrint both
    !insertmacro LOG_INSTALLER "Uninstall result check: code=$R0"
    !insertmacro LOG_INSTALLER "Uninstall attempts: $R5"
    Push "post-uninstall-result"
    Call CaptureEasyIdeaProcessSnapshot

    ${if} $installerUninstallLaunchFailed == "1"
      !insertmacro LOG_INSTALLER "Uninstall launch failed before a result code was returned."
      DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
      Return
    ${endif}

    ${if} $R0 != 0
      !insertmacro LOG_INSTALLER "Uninstall failed with code $R0. Full diagnostics: $installerDiagnosticLogPath"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0$\r$\n$\r$\nDiagnostics: $installerDiagnosticLogPath"
      DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
      SetErrorLevel 2
      Quit
    ${endif}

    !insertmacro LOG_INSTALLER "Uninstall completed successfully."
    Call PrepareInstallDirectoryBeforeExtraction
    StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !macroend

  !macro customUnInstallCheck
    !insertmacro EASYIDEA_HANDLE_UNINSTALL_RESULT
  !macroend

  !macro customUnInstallCheckCurrentUser
    !insertmacro EASYIDEA_HANDLE_UNINSTALL_RESULT
  !macroend

  ;------------------------------------------------------------------------------------------------
  ; Prerequisites, checked by customInit before anything is touched. The build must target the
  ; machine's processor, and the Visual C++ 2015-2022 runtime must be present: the app's native
  ; modules link against it. When it is missing it is downloaded from Microsoft (aka.ms) and installed
  ; quietly. Microsoft keeps the list of runtime downloads on learn.microsoft.com under
  ; cpp/windows/latest-supported-vc-redist.
  ;------------------------------------------------------------------------------------------------
  Var prereqSystemArch   ; the machine: x86, x64 or arm64
  Var prereqAppArch      ; the build: x64, arm64, or universal when it carries both
  Var prereqArchMatches  ; 1 when the build runs on the machine, else 0
  Var prereqVcInstalled  ; the runtime's registry "Installed" value: 1 when present, empty when absent

  !define EASYIDEA_DOWNLOAD_PAGE "https://honeymeta.com/easyidea"
  !define EASYIDEA_ARCH_MISMATCH_TEXT "Architecture Mismatch$\r$\n$\r$\nThis installer is not compatible with your system architecture.$\r$\nYour system: $prereqSystemArch$\r$\nApp architecture: $prereqAppArch$\r$\n$\r$\nPlease download the correct version from:$\r$\n${EASYIDEA_DOWNLOAD_PAGE}"
  ; $0 = what the download reported, $1 = the runtime's download address (EASYIDEA_INSTALL_VC_RUNTIME)
  !define EASYIDEA_VC_DOWNLOAD_FAILED_TEXT "Failed to download Microsoft Visual C++ Redistributable.$\r$\n$\r$\nError: $0$\r$\n$\r$\nWould you like to open the download page in your browser?$\r$\n$1"
  !define EASYIDEA_VC_INSTALL_FAILED_TEXT "Microsoft Visual C++ Redistributable installation failed.$\r$\n$\r$\nWould you like to open the download page in your browser?$\r$\n$1$\r$\n$\r$\nThe installation of ${PRODUCT_NAME} cannot continue."

  ; Sets prereqSystemArch, prereqAppArch and prereqArchMatches.
  Function EasyIdeaCheckArchitecture
    Push $0

    ; RunningX64 is true on any 64-bit Windows, ARM64 included. This 32-bit installer then sees the
    ; real processor in PROCESSOR_ARCHITEW6432; PROCESSOR_ARCHITECTURE is checked as well.
    StrCpy $prereqSystemArch "x86"
    ${If} ${RunningX64}
      StrCpy $prereqSystemArch "x64"
      ReadEnvStr $0 "PROCESSOR_ARCHITECTURE"
      ${If} $0 == "ARM64"
        StrCpy $prereqSystemArch "arm64"
      ${EndIf}
      ReadEnvStr $0 "PROCESSOR_ARCHITEW6432"
      ${If} $0 == "ARM64"
        StrCpy $prereqSystemArch "arm64"
      ${EndIf}
    ${EndIf}

    ; electron-builder defines APP_64_NAME / APP_ARM64_NAME for each package the installer carries;
    ; a build that names neither counts as x64
    !ifdef APP_64_NAME & APP_ARM64_NAME
      StrCpy $prereqAppArch "universal"
    !else ifdef APP_ARM64_NAME
      StrCpy $prereqAppArch "arm64"
    !else
      StrCpy $prereqAppArch "x64"
    !endif

    StrCpy $prereqArchMatches "0"
    ${If} $prereqAppArch == "universal"
    ${OrIf} $prereqAppArch == $prereqSystemArch
      StrCpy $prereqArchMatches "1"
    ${EndIf}

    Pop $0
  FunctionEnd

  ; Sets prereqVcInstalled from the runtime of the machine's processor (prereqSystemArch). The value is
  ; read in the installer's own (32-bit) view of HKLM\SOFTWARE, without SetRegView.
  Function EasyIdeaCheckVcRuntime
    StrCpy $prereqVcInstalled ""
    ${If} $prereqSystemArch == "arm64"
      ReadRegDWORD $prereqVcInstalled HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\ARM64" "Installed"
    ${Else}
      ReadRegDWORD $prereqVcInstalled HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
    ${EndIf}
  FunctionEnd

  ; Downloads the runtime for the machine's processor into $TEMP, runs its quiet setup and reads the
  ; registry again (the setup's exit code is not reliable). On a failed download or setup the user is
  ; told and may open the download address; prereqVcInstalled then stays other than 1.
  ; A macro, not a function: inetc is one of electron-builder's plugins, whose folder is only added to
  ; the plugin path after this file is included, so the call must be expanded inside customInit.
  !macro EASYIDEA_INSTALL_VC_RUNTIME
    Push $0
    Push $1
    Push $2

    StrCpy $0 "x64"
    ${If} $prereqSystemArch == "arm64"
      StrCpy $0 "arm64"
    ${EndIf}
    StrCpy $1 "https://aka.ms/vs/17/release/vc_redist.$0.exe"
    StrCpy $2 "$TEMP\vc_redist.$0.exe"

    inetc::get /CAPTION " " /BANNER "Downloading Microsoft Visual C++ Redistributable..." $1 $2 /END
    Pop $0
    ${If} $0 != "OK"
      StrCpy $prereqVcInstalled ""
      MessageBox MB_ICONSTOP|MB_YESNO "${EASYIDEA_VC_DOWNLOAD_FAILED_TEXT}" IDNO vc_runtime_done
      ExecShell "open" $1
      Goto vc_runtime_done
    ${EndIf}

    ExecWait '"$2" /install /quiet /norestart'
    Call EasyIdeaCheckVcRuntime
    ${If} $prereqVcInstalled != "1"
      MessageBox MB_ICONSTOP|MB_YESNO "${EASYIDEA_VC_INSTALL_FAILED_TEXT}" IDNO vc_runtime_done
      ExecShell "open" $1
    ${EndIf}

  vc_runtime_done:
    Pop $2
    Pop $1
    Pop $0
  !macroend
!endif

!ifdef BUILD_UNINSTALLER
  !include getProcessInfo.nsh

  Var pid
  Var uninstallerDiagnosticLogPath
  Var uninstallerDiagnosticLatestPath
  Var uninstallerPowerShellPath
  Var uninstallerLockReleaseScriptPath
  Var uninstallerLastBusyFile
  Var uninstallerStageAttempts

  Function un.AppendUninstallerDiagnosticLine
    Exch $0
    Push $1

    StrCmp $uninstallerDiagnosticLogPath "" un_append_done

    ClearErrors
    FileOpen $1 "$uninstallerDiagnosticLogPath" a
    IfErrors un_append_done
    FileSeek $1 0 END
    FileWrite $1 "$0$\r$\n"
    FileClose $1

  un_append_done:
    Pop $1
    Pop $0
  FunctionEnd

  Function un.EnsureLockReleaseScript
    StrCpy $uninstallerLockReleaseScriptPath "$PLUGINSDIR\release-locked-file.ps1"
    IfFileExists "$uninstallerLockReleaseScriptPath" un_lock_script_done

    SetOutPath $PLUGINSDIR
    File /oname=release-locked-file.ps1 "${BUILD_RESOURCES_DIR}\release-locked-file.ps1"

  un_lock_script_done:
  FunctionEnd

  Function un.TryReleaseLockedFile
    Exch $0
    Push $1

    Call un.EnsureLockReleaseScript

    ${IfNot} ${FileExists} "$uninstallerPowerShellPath"
      StrCpy $1 127
      Goto un_release_done
    ${EndIf}

    nsExec::Exec `"$uninstallerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -File "$uninstallerLockReleaseScriptPath" -LockFile "$0" -InstallRoot "$INSTDIR" -LogPath "$uninstallerDiagnosticLogPath"`
    Pop $1

  un_release_done:
    Pop $0
    Exch $1
  FunctionEnd

  !macro UN_LOG MESSAGE
    DetailPrint "${MESSAGE}"
    Push "${MESSAGE}"
    Call un.AppendUninstallerDiagnosticLine
  !macroend

  ; Deletes SHCTX\<subkey> only when it has no subkeys and no values at all (not even a default),
  ; i.e. when it is a parent key the installer created for its own entries. Usage: Push key / Call.
  Function un.EasyIdeaDeleteRegKeyIfEmpty
    Exch $0
    Push $1

    ClearErrors
    EnumRegKey $1 SHCTX "$0" 0
    IfErrors keep_key
    StrCmp $1 "" 0 keep_key
    ClearErrors
    EnumRegValue $1 SHCTX "$0" 0
    IfErrors keep_key
    StrCmp $1 "" 0 keep_key
    ; EnumRegValue reports the unnamed default value as "" as well, so look for it explicitly
    ClearErrors
    ReadRegStr $1 SHCTX "$0" ""
    IfErrors 0 keep_key
    ClearErrors
    ReadRegDWORD $1 SHCTX "$0" ""
    IfErrors 0 keep_key
    DeleteRegKey SHCTX "$0"

  keep_key:
    ClearErrors
    Pop $1
    Pop $0
  FunctionEnd

  ; The easyidea:// handler and the notification shortcut/activator EasyIdea registers for the current user
  ; while it runs (see remove-user-registrations.ps1). Only entries that point at this install's executable
  ; are removed; user data is not touched. A macro, like the other uninstaller steps that name the
  ; executable: electron-builder defines APP_EXECUTABLE_FILENAME only after this file is included.
  !macro EASYIDEA_REMOVE_USER_REGISTRATIONS
    Push $0
    ${If} ${FileExists} "$uninstallerPowerShellPath"
      SetOutPath $PLUGINSDIR
      File /oname=remove-user-registrations.ps1 "${BUILD_RESOURCES_DIR}\remove-user-registrations.ps1"
      nsExec::Exec `"$uninstallerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\remove-user-registrations.ps1" -InstallRoot "$INSTDIR" -ExeName "${APP_EXECUTABLE_FILENAME}" -LogPath "$uninstallerDiagnosticLogPath"`
      Pop $0
      !insertmacro UN_LOG "User registration cleanup exit code: $0"
    ${Else}
      !insertmacro UN_LOG "PowerShell unavailable; keeping the per-user easyidea:// handler and shortcut."
    ${EndIf}
    Pop $0
  !macroend

  ; Removes exactly what EASYIDEA_REGISTER_DOCX_OPEN_WITH wrote. Other apps' OpenWithProgids values,
  ; Word's ProgIDs and the .docx default value are left alone. A real uninstall (not the one an update
  ; runs) also removes the per-user registrations EasyIdea made while it ran.
  !macro customUnInstall
    ${ifNot} ${isUpdated}
      !insertmacro EASYIDEA_REMOVE_USER_REGISTRATIONS
    ${endIf}
    !insertmacro UN_LOG "Removing .docx Open-with entries (installMode=$installMode)."
    DeleteRegValue SHCTX "${EASYIDEA_CLASSES_KEY}\.docx\OpenWithProgids" "${EASYIDEA_DOCX_PROGID}"
    DeleteRegKey SHCTX "${EASYIDEA_CLASSES_KEY}\${EASYIDEA_DOCX_PROGID}"
    DeleteRegKey SHCTX "${EASYIDEA_CLASSES_KEY}\Applications\${APP_EXECUTABLE_FILENAME}"
    DeleteRegKey SHCTX "${EASYIDEA_CLASSES_KEY}\SystemFileAssociations\.docx\shell\${EASYIDEA_DOCX_VERB}"
    ; parent keys a per-user install may have created; kept when anything else lives in them
    Push "${EASYIDEA_CLASSES_KEY}\.docx\OpenWithProgids"
    Call un.EasyIdeaDeleteRegKeyIfEmpty
    Push "${EASYIDEA_CLASSES_KEY}\.docx"
    Call un.EasyIdeaDeleteRegKeyIfEmpty
    Push "${EASYIDEA_CLASSES_KEY}\SystemFileAssociations\.docx\shell"
    Call un.EasyIdeaDeleteRegKeyIfEmpty
    Push "${EASYIDEA_CLASSES_KEY}\SystemFileAssociations\.docx"
    Call un.EasyIdeaDeleteRegKeyIfEmpty
    System::Call '${EASYIDEA_NOTIFY_ASSOC_CHANGED}'
  !macroend

  !macro UN_KILL_EASYIDEA_RESIDUAL_PROCESSES
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4

    StrCmp $uninstallerPowerShellPath "" 0 +2
    StrCpy $uninstallerPowerShellPath "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"

    ${GetProcessInfo} 0 $pid $1 $2 $3 $4

    ${If} ${FileExists} "$uninstallerPowerShellPath"
      nsExec::Exec `"$uninstallerPowerShellPath" -NoProfile -ExecutionPolicy Bypass -C "$$ErrorActionPreference='SilentlyContinue'; $$selfPid=[int]'$pid'; $$installKey='${INSTALL_REGISTRY_KEY}'; $$excluded=New-Object 'System.Collections.Generic.HashSet[int]'; function Add-ExcludedAncestors([int]$$processId){ $$current=$$processId; while($$current){ try { $$proc=Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $$current) -ErrorAction Stop } catch { break }; [void]$$excluded.Add([int]$$proc.ProcessId); $$parent=[int]$$proc.ParentProcessId; if($$parent -le 0 -or $$parent -eq $$current -or $$excluded.Contains($$parent)){ break }; $$current=$$parent } }; Add-ExcludedAncestors $$PID; Add-ExcludedAncestors $$selfPid; $$installKey='${INSTALL_REGISTRY_KEY}'; $$roots=@('$INSTDIR'); foreach($$hive in @('HKEY_LOCAL_MACHINE','HKEY_CURRENT_USER')){ $$regPath='Registry::' + $$hive + '\' + $$installKey; $$location=(Get-ItemProperty -Path $$regPath -Name InstallLocation -ErrorAction SilentlyContinue).InstallLocation; if(-not [string]::IsNullOrWhiteSpace($$location)){ $$roots += $$location } }; $$roots=@($$roots | ? { -not [string]::IsNullOrWhiteSpace($$_) } | Select-Object -Unique); $$targets = @(Get-CimInstance -ClassName Win32_Process | ? { $$proc=$$_; if($$excluded.Contains([int]$$proc.ProcessId)){ $$false } else { $$matchesRoot=$$false; foreach($$root in $$roots){ if(($$proc.ExecutablePath -and $$proc.ExecutablePath.StartsWith($$root, [System.StringComparison]::CurrentCultureIgnoreCase)) -or ($$proc.CommandLine -and $$proc.CommandLine.IndexOf($$root, [System.StringComparison]::CurrentCultureIgnoreCase) -ge 0)){ $$matchesRoot=$$true; break } }; $$matchesRoot } }); foreach ($$proc in ($$targets | Sort-Object -Property ProcessId -Descending -Unique)) { & "$$env:SystemRoot\System32\taskkill.exe" /PID $$proc.ProcessId /F *> $$null }; exit 0"`
      Pop $0
      !insertmacro UN_LOG "Uninstaller residual cleanup command exit code: $0"
    ${Else}
      !ifdef INSTALL_MODE_PER_ALL_USERS
        nsExec::Exec `taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $pid"`
      !else
        nsExec::Exec `taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "PID ne $pid" /FI "USERNAME eq %USERNAME%"`
      !endif
      Pop $0
      !insertmacro UN_LOG "Uninstaller fallback residual cleanup exit code: $0"
    ${EndIf}

    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  !macroend

  !macro customCheckAppRunning
    !insertmacro IS_POWERSHELL_AVAILABLE
    SetDetailsPrint both
    !insertmacro UN_LOG "Uninstaller checkAppRunning begin"
    !insertmacro UN_KILL_EASYIDEA_RESIDUAL_PROCESSES
    Sleep 1000
    !insertmacro _CHECK_APP_RUNNING
    !insertmacro UN_KILL_EASYIDEA_RESIDUAL_PROCESSES
    !insertmacro UN_LOG "Uninstaller checkAppRunning end"
  !macroend

  !macro customUnInit
    Push $0
    Push $1

    GetTempFileName $0 $TEMP
    Delete "$0"
    ; The uninstaller is a 32-bit process. The 64-bit PowerShell sees the registry the app wrote to; in the
    ; 32-bit one, Software\Classes\CLSID is the WOW6432Node copy, and the notification key would stay behind.
    StrCpy $uninstallerPowerShellPath "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    IfFileExists "$uninstallerPowerShellPath" +2 0
    StrCpy $uninstallerPowerShellPath "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $uninstallerDiagnosticLogPath "$0.easyidea-uninstaller.log"
    StrCpy $uninstallerDiagnosticLatestPath "$TEMP\EasyIdea-uninstaller-diagnostics.latest.txt"
    Delete "$uninstallerDiagnosticLatestPath"

    FileOpen $1 "$uninstallerDiagnosticLatestPath" w
    FileWrite $1 "$uninstallerDiagnosticLogPath$\r$\n"
    FileClose $1

    Push "=== EasyIdea uninstaller diagnostics ==="
    Call un.AppendUninstallerDiagnosticLine
    Push "Session log=$uninstallerDiagnosticLogPath"
    Call un.AppendUninstallerDiagnosticLine
    Push "Uninstaller EXE=$EXEPATH"
    Call un.AppendUninstallerDiagnosticLine
    Push "INSTDIR=$INSTDIR"
    Call un.AppendUninstallerDiagnosticLine

    Pop $1
    Pop $0
  !macroend

  !macro customRemoveFiles
    ${if} ${isUpdated}
      !insertmacro UN_LOG "Updated uninstall: staging old install into $PLUGINSDIR\old-install"
      CreateDirectory "$PLUGINSDIR\old-install"

      StrCpy $R5 0
      StrCpy $R6 0
      StrCpy $uninstallerLastBusyFile ""
      StrCpy $uninstallerStageAttempts 0
      stage_old_install_retry:
      IntOp $R6 $R6 + 1
      IntOp $uninstallerStageAttempts $uninstallerStageAttempts + 1
      !insertmacro UN_LOG "atomicRMDir attempt $uninstallerStageAttempts"
      !insertmacro UN_KILL_EASYIDEA_RESIDUAL_PROCESSES
      Sleep 500

      Push ""
      Call un.atomicRMDir
      Pop $R0

      ${if} $R0 != 0
        !insertmacro UN_LOG "Busy file during atomicRMDir attempt $uninstallerStageAttempts: $R0"

        ; Each attempt resumes where the previous one stopped (moved files stay in old-install), so a
        ; different busy file means the previous lock was released: antivirus/indexer scans of the
        ; ~10k runtime files. Keep going while that happens; only a file that stays busy counts toward
        ; the retry limit below.
        ${if} $R0 != $uninstallerLastBusyFile
          StrCpy $uninstallerLastBusyFile $R0
          ${if} $uninstallerStageAttempts < 60
            StrCpy $R6 1
          ${endif}
        ${endif}

        ${if} $R6 < 6
          Sleep 1500
          Goto stage_old_install_retry
        ${endif}

        ${if} $R5 < 2
          IntOp $R5 $R5 + 1
          Push $R0
          Call un.TryReleaseLockedFile
          Pop $R7
          !insertmacro UN_LOG "Restart Manager release attempt $R5 exit code: $R7"
          Sleep 1500
          Goto stage_old_install_retry
        ${endif}

        StrLen $R7 "$INSTDIR\resources\opencode-node\"
        StrCpy $R8 $R0 $R7
        ${if} $R8 == "$INSTDIR\resources\opencode-node\"
          !insertmacro UN_LOG "Scheduling locked OpenCode runtime file for reboot-time deletion: $R0"
          Delete /REBOOTOK "$R0"
          StrCpy $R0 0
        ${endif}

        ${if} $R0 == 0
          Goto stage_old_install_success
        ${endif}

        !insertmacro UN_LOG "File is busy, aborting: $R0"

        Push ""
        Call un.restoreFiles
        Pop $R0

        Abort `Can't rename "$INSTDIR" to "$PLUGINSDIR\old-install".`
      ${endif}

      stage_old_install_success:
    ${endif}

    !insertmacro UN_LOG "Removing install directory: $INSTDIR"
    RMDir /r $INSTDIR
  !macroend
!endif

  !macro customInit
    Call InitInstallerDiagnosticLog

  ; App-updater installs pass --updated and do not rely on the install-mode page,
  ; so per-machine upgrades must elevate before launching the old uninstaller.
  ${If} $hasPerMachineInstallation == "1"
  ${AndIf} ${isUpdated}
  ${AndIfNot} ${UAC_IsAdmin}
    !insertmacro LOG_INSTALLER "Per-machine update requires elevation; relaunching installer elevated."
    ShowWindow $HWNDPARENT ${SW_HIDE}
    !insertmacro UAC_RunElevated
    ${Switch} $0
      ${Case} 0
        ${Break}
      ${Case} 1223
        SetErrorLevel 1
        ${Break}
      ${Default}
        MessageBox mb_IconStop|mb_TopMost|mb_SetForeground "Unable to elevate, error $0"
        SetErrorLevel 1
        ${Break}
    ${EndSwitch}
    Quit
  ${EndIf}

  ; Silent installs also skip the install-mode page, so preserve the upstream
  ; per-machine elevation behavior for that path as well.
  ${If} $hasPerMachineInstallation == "1"
  ${AndIf} ${Silent}
  ${AndIfNot} ${UAC_IsAdmin}
    !insertmacro LOG_INSTALLER "Silent per-machine install requires elevation; relaunching installer elevated."
    ShowWindow $HWNDPARENT ${SW_HIDE}
    !insertmacro UAC_RunElevated
    ${Switch} $0
      ${Case} 0
        ${Break}
      ${Case} 1223
        SetErrorLevel 1
        ${Break}
      ${Default}
        MessageBox mb_IconStop|mb_TopMost|mb_SetForeground "Unable to elevate, error $0"
        SetErrorLevel 1
        ${Break}
    ${EndSwitch}
    Quit
  ${EndIf}

  Push "customInit-start"
  Call AppendInstallerDiagnosticLine
  Call ConfigureSameDriveUpgradeTemp
  Call BackupResearchClawConfig
  Push "customInit-after-researchclaw-backup"
  Call AppendInstallerDiagnosticLine
  ; Prerequisites (see EasyIdeaCheckArchitecture): a build for another processor stops here, and a
  ; missing Visual C++ runtime is installed or the installation ends.
  Push "customInit-before-architecture-check"
  Call AppendInstallerDiagnosticLine
  Call EasyIdeaCheckArchitecture
  !insertmacro LOG_INSTALLER "Architecture check result: compatible=$prereqArchMatches system=$prereqSystemArch app=$prereqAppArch"
  ${If} $prereqArchMatches != "1"
    MessageBox MB_ICONEXCLAMATION "${EASYIDEA_ARCH_MISMATCH_TEXT}"
    ExecShell "open" "${EASYIDEA_DOWNLOAD_PAGE}"
    Abort
  ${EndIf}

  Push "customInit-before-vcredist-check"
  Call AppendInstallerDiagnosticLine
  Call EasyIdeaCheckVcRuntime
  !insertmacro LOG_INSTALLER "VC++ redistributable check result: installed=$prereqVcInstalled arch=$prereqSystemArch"
  ${If} $prereqVcInstalled != "1"
    !insertmacro EASYIDEA_INSTALL_VC_RUNTIME
    ${If} $prereqVcInstalled != "1"
      Abort
    ${EndIf}
  ${EndIf}
    Push "customInit-complete"
    Call AppendInstallerDiagnosticLine
!macroend

!ifndef BUILD_UNINSTALLER
  !macro customInstallMode
    ${If} ${isUpdated}
      !insertmacro LOG_INSTALLER "Update install mode page auto-selected."
      ${If} $hasPerMachineInstallation == "1"
      ${OrIf} $installMode == "all"
        StrCpy $isForceMachineInstall "1"
      ${Else}
        StrCpy $isForceCurrentInstall "1"
      ${EndIf}
    ${EndIf}
  !macroend
!endif

!macro customInstall
  !insertmacro LOG_INSTALLER "customInstall-start"
  Call RestoreResearchClawConfig
  StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !insertmacro LOG_INSTALLER "Finish page launch target: $launchLink"
  !insertmacro EASYIDEA_REGISTER_DOCX_OPEN_WITH
  !insertmacro LOG_INSTALLER "customInstall-complete"
!macroend
