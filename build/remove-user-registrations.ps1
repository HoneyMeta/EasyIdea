param(
  [Parameter(Mandatory = $true)]
  [string]$InstallRoot,

  [Parameter(Mandatory = $true)]
  [string]$ExeName,

  [string]$LogPath
)

# Run by the uninstaller (not for an update): removes what EasyIdea registered for the current user at run
# time, which electron-builder's uninstaller does not know about:
# - HKCU\Software\Classes\easyidea, the easyidea:// handler app.setAsDefaultProtocolClient writes;
# - the Start-menu shortcut and the HKCU\Software\Classes\CLSID\{...} key Electron creates for toast
#   notifications on the first notification (its EnsureShortcut / EnsureCLSIDRegistry, unpackaged apps).
# Each goes only when it points at this install's executable, so another EasyIdea install keeps its own.
# Nothing under the user's data folders is touched.

$ErrorActionPreference = 'Stop'

function Append-Log {
  param([string]$Message)

  if (-not [string]::IsNullOrWhiteSpace($LogPath)) {
    try {
      Add-Content -LiteralPath $LogPath -Encoding UTF8 -Value $Message
    } catch {
      # Logging must never stop the uninstall.
    }
  }
}

# True when $Command runs $Exe: the exact path, quoted or not, alone or followed by arguments
# ("C:\Apps\EasyIdea\EasyIdea.exe" "%1"). A path that only starts the same way does not count.
function Test-CommandRunsExe {
  param([string]$Command, [string]$Exe)

  if ([string]::IsNullOrWhiteSpace($Command) -or [string]::IsNullOrWhiteSpace($Exe)) {
    return $false
  }
  $escaped = [regex]::Escape($Exe)
  $pattern = '^\s*(?:"' + $escaped + '"|' + $escaped + ')(?=$|\s)'
  return [regex]::IsMatch($Command, $pattern, [Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

function Remove-ProtocolHandler {
  param([string]$Exe)

  $key = 'HKCU:\Software\Classes\easyidea'
  $command = (Get-ItemProperty -LiteralPath "$key\shell\open\command" -ErrorAction SilentlyContinue).'(default)'
  if (Test-CommandRunsExe -Command $command -Exe $Exe) {
    Remove-Item -LiteralPath $key -Recurse -Force
    Append-Log "Removed the easyidea:// handler: $command"
  } elseif ($command) {
    Append-Log "Kept the easyidea:// handler of another install: $command"
  }
}

function Remove-NotificationActivators {
  param([string]$Exe)

  foreach ($key in @(Get-ChildItem -LiteralPath 'HKCU:\Software\Classes\CLSID' -ErrorAction SilentlyContinue)) {
    $name = (Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue).'(default)'
    if ($name -ne 'Electron Notification Activator') {
      continue
    }
    $server = (Get-ItemProperty -LiteralPath (Join-Path $key.PSPath 'LocalServer32') -ErrorAction SilentlyContinue).'(default)'
    if (Test-CommandRunsExe -Command $server -Exe $Exe) {
      Remove-Item -LiteralPath $key.PSPath -Recurse -Force
      Append-Log ("Removed the notification activator {0}" -f $key.PSChildName)
    }
  }
}

function Remove-NotificationShortcuts {
  param([string]$Exe)

  $programs = [Environment]::GetFolderPath('Programs')
  if ([string]::IsNullOrWhiteSpace($programs) -or -not (Test-Path -LiteralPath $programs)) {
    return
  }
  $shell = New-Object -ComObject WScript.Shell
  foreach ($link in @(Get-ChildItem -LiteralPath $programs -Filter '*.lnk' -File -ErrorAction SilentlyContinue)) {
    try {
      $target = $shell.CreateShortcut($link.FullName).TargetPath
    } catch {
      continue
    }
    if (Test-CommandRunsExe -Command $target -Exe $Exe) {
      Remove-Item -LiteralPath $link.FullName -Force
      Append-Log "Removed the Start-menu shortcut $($link.FullName)"
    }
  }
}

$exe = Join-Path ([IO.Path]::GetFullPath($InstallRoot).TrimEnd('\')) $ExeName
Append-Log "--- remove user registrations for $exe ---"
foreach ($step in @('Remove-ProtocolHandler', 'Remove-NotificationActivators', 'Remove-NotificationShortcuts')) {
  try {
    & $step -Exe $exe
  } catch {
    Append-Log ("{0} failed: {1}" -f $step, $_.Exception.Message)
  }
}
exit 0
