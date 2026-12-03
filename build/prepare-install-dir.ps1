param(
  [Parameter(Mandatory = $true)]
  [string]$InstallRoot,

  [Parameter(Mandatory = $true)]
  [string]$Version,

  [Parameter(Mandatory = $true)]
  [string]$LogPath
)

$ErrorActionPreference = 'Stop'

function Append-Log {
  param([string]$Message)

  if (-not [string]::IsNullOrWhiteSpace($LogPath)) {
    try {
      Add-Content -LiteralPath $LogPath -Encoding UTF8 -Value $Message
    } catch {
      # Logging must never block the installer recovery path.
    }
  }
}

function Test-EasyIdeaInstallRoot {
  param([string]$Root)

  if (-not (Test-Path -LiteralPath $Root)) {
    return $false
  }

  $markers = @(
    (Join-Path $Root 'EasyIdea.exe'),
    (Join-Path $Root 'Uninstall EasyIdea.exe'),
    (Join-Path $Root 'resources\app.asar'),
    (Join-Path $Root 'resources\app.asar.unpacked'),
    (Join-Path $Root 'resources\opencode-node')
  )

  foreach ($marker in $markers) {
    if (Test-Path -LiteralPath $marker) {
      return $true
    }
  }

  return $false
}

function Test-SharedFolderRoot {
  param([string]$Root)

  $normalized = [IO.Path]::GetFullPath($Root).TrimEnd('\')
  if ($normalized.Length -le 3 -or $normalized -ieq ([IO.Path]::GetPathRoot($normalized)).TrimEnd('\')) {
    return $true
  }

  $shared = @(
    $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432, $env:SystemRoot, $env:USERPROFILE,
    $env:LOCALAPPDATA, "$env:LOCALAPPDATA\Programs", $env:APPDATA, $env:PUBLIC,
    [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('MyDocuments'),
    (Join-Path $env:USERPROFILE 'Downloads')
  )
  foreach ($folder in $shared) {
    if (-not [string]::IsNullOrWhiteSpace($folder) -and $normalized -ieq ([IO.Path]::GetFullPath($folder).TrimEnd('\'))) {
      return $true
    }
  }

  return $false
}

function Test-PathUnderRoot {
  param([string]$Path, [string]$Root)

  if ([string]::IsNullOrWhiteSpace($Path) -or [string]::IsNullOrWhiteSpace($Root)) {
    return $false
  }
  try {
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
  } catch {
    return $false
  }
  # "C:\Apps\EasyIdea" contains "C:\Apps\EasyIdea\x.exe", not "C:\Apps\EasyIdea-old\x.exe"
  return ($full -ieq $rootFull) -or $full.StartsWith($rootFull + '\', [StringComparison]::OrdinalIgnoreCase)
}

function Test-CommandLineMentionsRoot {
  param([string]$CommandLine, [string]$Root)

  if ([string]::IsNullOrWhiteSpace($CommandLine) -or [string]::IsNullOrWhiteSpace($Root)) {
    return $false
  }
  $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
  # the root as a whole path: followed by a separator, a quote, a space or the end ("_?=C:\Apps\EasyIdea")
  $pattern = [regex]::Escape($rootFull) + '(?=$|[\\/"''\s])'
  return [regex]::IsMatch($CommandLine, $pattern, [Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

# The processes to end before the install folder is replaced: those whose executable is inside it or whose
# command line names it (EasyIdea, its helpers and runtimes, the old version's uninstaller started with
# "_?=<folder>"), and every process they started. This script and the installers above it are left alone,
# except an EasyIdea.exe that started the installer (an in-app update). Nothing is matched by process name
# alone: other programs ship an EasyIdea.exe, UnInstDaemon.exe or elevate.exe of their own (an
# UnInstDaemon.exe of Bing Wallpaper was killed that way).
# $Processes are Win32_Process-shaped objects: ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine.
function Select-EasyIdeaProcesses {
  param(
    [object[]]$Processes,
    [string]$Root,
    [int]$SelfPid
  )

  $byPid = @{}
  foreach ($proc in $Processes) {
    $byPid[[int]$proc.ProcessId] = $proc
  }

  $excluded = New-Object 'System.Collections.Generic.HashSet[int]'
  $currentPid = $SelfPid
  while ($currentPid -gt 0 -and $byPid.ContainsKey($currentPid)) {
    $current = $byPid[$currentPid]
    if ($current.Name -ine 'EasyIdea.exe') {
      [void]$excluded.Add($currentPid)
    }
    $parentPid = [int]$current.ParentProcessId
    if ($parentPid -le 0 -or $parentPid -eq $currentPid -or $excluded.Contains($parentPid)) {
      break
    }
    $currentPid = $parentPid
  }

  $targets = New-Object 'System.Collections.Generic.Dictionary[int,object]'
  foreach ($proc in $Processes) {
    $procId = [int]$proc.ProcessId
    if ($excluded.Contains($procId)) {
      continue
    }
    if ((Test-PathUnderRoot -Path $proc.ExecutablePath -Root $Root) -or
      (Test-CommandLineMentionsRoot -CommandLine $proc.CommandLine -Root $Root)) {
      $targets[$procId] = $proc
    }
  }

  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($proc in $Processes) {
      $procId = [int]$proc.ProcessId
      if ($excluded.Contains($procId) -or $targets.ContainsKey($procId)) {
        continue
      }
      if ($targets.ContainsKey([int]$proc.ParentProcessId)) {
        $targets[$procId] = $proc
        $changed = $true
      }
    }
  }

  return [pscustomobject]@{
    Targets  = @($targets.Values | Sort-Object { [int]$_.ProcessId } -Descending)
    Excluded = @($excluded)
  }
}

function Stop-EasyIdeaProcesses {
  param([string]$Root)

  $all = @(Get-CimInstance -ClassName Win32_Process -ErrorAction SilentlyContinue)
  $selection = Select-EasyIdeaProcesses -Processes $all -Root $Root -SelfPid $PID
  foreach ($excludedPid in $selection.Excluded) {
    Append-Log ("PREP_EXCLUDE_ANCESTOR pid={0}" -f $excludedPid)
  }

  foreach ($proc in $selection.Targets) {
    try {
      Append-Log ("PREP_KILL pid={0} name={1} exe={2}" -f $proc.ProcessId, $proc.Name, $proc.ExecutablePath)
      & "$env:SystemRoot\System32\taskkill.exe" /PID $proc.ProcessId /F *> $null
    } catch {
      Append-Log ("PREP_KILL_ERROR pid={0} message={1}" -f $proc.ProcessId, $_.Exception.Message)
    }
  }
}

function New-FallbackInstallRoot {
  param([string]$Root, [string]$Version)

  $parent = Split-Path -Parent $Root
  $leaf = Split-Path -Leaf $Root

  foreach ($suffix in @("-$Version", "-new-$Version", "-install-$Version")) {
    $candidate = Join-Path $parent ($leaf + $suffix)
    if (-not (Test-Path -LiteralPath $candidate)) {
      New-Item -ItemType Directory -Force -Path $candidate | Out-Null
      return $candidate
    }
  }

  $stamp = Get-Date -Format 'yyyyMMddHHmmss'
  $candidate = Join-Path $parent ($leaf + "-install-$Version-$stamp")
  New-Item -ItemType Directory -Force -Path $candidate | Out-Null
  return $candidate
}

function Test-CanWriteInstallRoot {
  param([string]$Root)

  $probe = Join-Path $Root ('.easyidea-write-test-{0}.tmp' -f $PID)

  try {
    New-Item -ItemType Directory -Force -Path $Root | Out-Null
    Set-Content -LiteralPath $probe -Encoding ASCII -Value 'ok' -ErrorAction Stop
    Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
    return $true
  } catch {
    Append-Log ("Write probe failed for {0}: {1}" -f $Root, $_.Exception.Message)
    Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
    return $false
  }
}

function Register-RunOnceCleanup {
  param([string]$Root)

  try {
    $escaped = $Root.Replace('"', '""')
    $command = "cmd.exe /c timeout /t 10 /nobreak >nul & rmdir /s /q ""$escaped"""
    New-ItemProperty `
      -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce' `
      -Name ('EasyIdeaCleanupOldInstall-' + (Split-Path -Leaf $Root)) `
      -Value $command `
      -PropertyType String `
      -Force | Out-Null
    Append-Log "Registered RunOnce cleanup for $Root"
  } catch {
    Append-Log ("RunOnce cleanup registration failed: {0}" -f $_.Exception.Message)
  }
}

function Write-SelectedRoot {
  param([string]$Selected)

  # The installer reads this back through the console code page, which cannot carry a non-ASCII path
  # (e.g. a Chinese folder name on an English-locale Windows). Report the choice relative to the
  # InstallRoot the installer passed in: "SAME", or the ASCII suffix of a fallback root next to it.
  if ($Selected -ieq $resolvedRoot) {
    [Console]::Write('SAME')
  } elseif ($Selected.StartsWith($resolvedRoot, [StringComparison]::OrdinalIgnoreCase)) {
    [Console]::Write('SUFFIX:' + $Selected.Substring($resolvedRoot.Length))
  } else {
    [Console]::Write($Selected)
  }
}

Append-Log "--- prepare install directory ---"
Append-Log "InstallRoot=$InstallRoot"

if ([string]::IsNullOrWhiteSpace($InstallRoot)) {
  exit 2
}

$resolvedRoot = [IO.Path]::GetFullPath($InstallRoot)
Stop-EasyIdeaProcesses -Root $resolvedRoot
Start-Sleep -Milliseconds 1500

if (-not (Test-Path -LiteralPath $resolvedRoot)) {
  New-Item -ItemType Directory -Force -Path $resolvedRoot | Out-Null
  if (Test-CanWriteInstallRoot -Root $resolvedRoot) {
    Write-SelectedRoot $resolvedRoot
  } else {
    Write-SelectedRoot (New-FallbackInstallRoot -Root $resolvedRoot -Version $Version)
  }
  exit 0
}

if (-not (Test-EasyIdeaInstallRoot -Root $resolvedRoot)) {
  Append-Log 'No EasyIdea install markers found; keeping selected install root.'
  New-Item -ItemType Directory -Force -Path $resolvedRoot | Out-Null
  if (Test-CanWriteInstallRoot -Root $resolvedRoot) {
    Write-SelectedRoot $resolvedRoot
  } else {
    Write-SelectedRoot (New-FallbackInstallRoot -Root $resolvedRoot -Version $Version)
  }
  exit 0
}

if (Test-SharedFolderRoot -Root $resolvedRoot) {
  # EasyIdea was installed straight into a drive root or a shared folder; never delete that recursively.
  Append-Log "Install root is a shared folder; extracting over the existing files: $resolvedRoot"
  Write-SelectedRoot $resolvedRoot
  exit 0
}

$stamp = Get-Date -Format 'yyyyMMddHHmmss'
$parent = Split-Path -Parent $resolvedRoot
$leaf = Split-Path -Leaf $resolvedRoot
$oldRoot = Join-Path $parent ($leaf + ".old-" + $stamp)

# Move the old version aside first. Deleting ~15k files in place fails on whichever file antivirus/the
# indexer is holding at that moment (it moves on to another file each time), while renaming the folder is
# a single operation that still works then. The renamed copy is deleted best-effort right away, and
# whatever is still held at that point at the next logon.
try {
  Rename-Item -LiteralPath $resolvedRoot -NewName (Split-Path -Leaf $oldRoot) -ErrorAction Stop
  Append-Log "Renamed stale install root to $oldRoot"
  New-Item -ItemType Directory -Force -Path $resolvedRoot | Out-Null
  for ($pass = 1; $pass -le 3 -and (Test-Path -LiteralPath $oldRoot); $pass++) {
    if ($pass -gt 1) {
      Start-Sleep -Milliseconds 1000
    }
    Remove-Item -LiteralPath $oldRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $oldRoot) {
    Append-Log 'Some old files are still in use; removing the rest at next logon.'
    Register-RunOnceCleanup -Root $oldRoot
  } else {
    Append-Log 'Removed the old install.'
  }
  if (Test-CanWriteInstallRoot -Root $resolvedRoot) {
    Write-SelectedRoot $resolvedRoot
  } else {
    Write-SelectedRoot (New-FallbackInstallRoot -Root $resolvedRoot -Version $Version)
  }
  exit 0
} catch {
  Append-Log ("Rename stale install root failed: {0}" -f $_.Exception.Message)
}

# The folder itself is held open (e.g. an Explorer window inside it): delete in place instead. Each pass
# removes everything that is not held at that moment.
for ($attempt = 1; $attempt -le 5; $attempt++) {
  Remove-Item -LiteralPath $resolvedRoot -Recurse -Force -ErrorAction SilentlyContinue
  if (-not (Get-ChildItem -LiteralPath $resolvedRoot -Recurse -File -Force -ErrorAction SilentlyContinue | Select-Object -First 1)) {
    Append-Log "Removed stale install files in place (attempt $attempt)."
    New-Item -ItemType Directory -Force -Path $resolvedRoot | Out-Null
    if (Test-CanWriteInstallRoot -Root $resolvedRoot) {
      Write-SelectedRoot $resolvedRoot
    } else {
      Write-SelectedRoot (New-FallbackInstallRoot -Root $resolvedRoot -Version $Version)
    }
    exit 0
  }
  Append-Log "Stale install files still in use after attempt $attempt."
  Start-Sleep -Milliseconds 1500
}

$fallback = New-FallbackInstallRoot -Root $resolvedRoot -Version $Version
Append-Log "Falling back to alternate install root: $fallback"
Register-RunOnceCleanup -Root $resolvedRoot
Write-SelectedRoot $fallback
exit 0
