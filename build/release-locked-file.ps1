param(
  [Parameter(Mandatory = $true)]
  [string]$LockFile,

  [Parameter(Mandatory = $true)]
  [string]$InstallRoot,

  [Parameter(Mandatory = $true)]
  [string]$LogPath
)

$ErrorActionPreference = 'Stop'

function Append-Log {
  param([string]$Message)

  if (-not [string]::IsNullOrWhiteSpace($LogPath)) {
    Add-Content -LiteralPath $LogPath -Encoding UTF8 -Value $Message
  }
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

public enum RM_APP_TYPE
{
    RmUnknownApp = 0,
    RmMainWindow = 1,
    RmOtherWindow = 2,
    RmService = 3,
    RmExplorer = 4,
    RmConsole = 5,
    RmCritical = 1000
}

[StructLayout(LayoutKind.Sequential)]
public struct RM_UNIQUE_PROCESS
{
    public int dwProcessId;
    // ComTypes' FILETIME: plain FILETIME is ambiguous in Windows PowerShell 5.1 and the type would not compile
    public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime;
}

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct RM_PROCESS_INFO
{
    public RM_UNIQUE_PROCESS Process;

    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
    public string strAppName;

    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
    public string strServiceShortName;

    public RM_APP_TYPE ApplicationType;
    public UInt32 AppStatus;
    public UInt32 TSSessionId;

    [MarshalAs(UnmanagedType.Bool)]
    public bool bRestartable;
}

public static class RestartManagerNative
{
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    public static extern int RmStartSession(out UInt32 pSessionHandle, int dwSessionFlags, string strSessionKey);

    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    public static extern int RmRegisterResources(
        UInt32 pSessionHandle,
        UInt32 nFiles,
        string[] rgsFilenames,
        UInt32 nApplications,
        RM_UNIQUE_PROCESS[] rgApplications,
        UInt32 nServices,
        string[] rgsServiceNames);

    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    public static extern int RmGetList(
        UInt32 dwSessionHandle,
        out UInt32 pnProcInfoNeeded,
        ref UInt32 pnProcInfo,
        [In, Out] RM_PROCESS_INFO[] rgAffectedApps,
        ref UInt32 lpdwRebootReasons);

    [DllImport("rstrtmgr.dll")]
    public static extern int RmEndSession(UInt32 pSessionHandle);
}
'@

function Get-LockingProcesses {
  param([string]$Path)

  [uint32]$sessionHandle = 0
  $sessionKey = [Guid]::NewGuid().ToString('N')
  $result = [RestartManagerNative]::RmStartSession([ref]$sessionHandle, 0, $sessionKey)
  if ($result -ne 0) {
    throw "RmStartSession failed: $result"
  }

  try {
    [string[]]$resources = @($Path)
    $result = [RestartManagerNative]::RmRegisterResources($sessionHandle, [uint32]$resources.Length, $resources, 0, $null, 0, $null)
    if ($result -ne 0) {
      throw "RmRegisterResources failed: $result"
    }

    [uint32]$needed = 0
    [uint32]$count = 0
    [uint32]$rebootReasons = 0

    $result = [RestartManagerNative]::RmGetList($sessionHandle, [ref]$needed, [ref]$count, $null, [ref]$rebootReasons)
    if ($result -eq 234) {
      $count = $needed
      $processes = New-Object RM_PROCESS_INFO[] $count
      $result = [RestartManagerNative]::RmGetList($sessionHandle, [ref]$needed, [ref]$count, $processes, [ref]$rebootReasons)
      if ($result -ne 0) {
        throw "RmGetList failed: $result"
      }

      return @($processes | Select-Object -First $count)
    }

    if ($result -eq 0) {
      return @()
    }

    throw "RmGetList failed: $result"
  }
  finally {
    [void][RestartManagerNative]::RmEndSession($sessionHandle)
  }
}

Append-Log "--- Restart Manager lock analysis ---"
Append-Log "LockFile=$LockFile"

$lockingProcesses = Get-LockingProcesses -Path $LockFile
if (-not $lockingProcesses.Count) {
  Append-Log 'NO_LOCKERS_FOUND'
  exit 2
}

foreach ($entry in $lockingProcesses) {
  $lockerPid = $entry.Process.dwProcessId
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $lockerPid" -ErrorAction SilentlyContinue
  $name = if ($proc) { $proc.Name } elseif ($entry.strAppName) { $entry.strAppName } else { '<unknown>' }
  $exePath = if ($proc) { $proc.ExecutablePath } else { $null }
  $commandLine = if ($proc) { $proc.CommandLine } else { $null }

  # Only EasyIdea's own processes: the executable is inside the install folder or the command line names
  # it. A process name alone proves nothing (other programs ship an UnInstDaemon.exe or elevate.exe too).
  $rootFull = [IO.Path]::GetFullPath($InstallRoot).TrimEnd('\')
  $rootPattern = [regex]::Escape($rootFull) + '(?=$|[\\/"''\s])'
  $safeToKill = (
    ($exePath -and [regex]::IsMatch($exePath, '^' + $rootPattern, 'IgnoreCase')) -or
    ($commandLine -and [regex]::IsMatch($commandLine, $rootPattern, 'IgnoreCase'))
  )

  Append-Log ("LOCKER pid={0} name={1} safe={2} exe={3}" -f $lockerPid, $name, $safeToKill, $exePath)

  if ($safeToKill) {
    try {
      $taskKill = Start-Process -FilePath "$env:SystemRoot\System32\taskkill.exe" -ArgumentList @('/PID', "$lockerPid", '/T', '/F') -WindowStyle Hidden -PassThru -Wait
      Append-Log ("LOCKER_KILL pid={0} exit={1}" -f $lockerPid, $taskKill.ExitCode)
    }
    catch {
      Append-Log ("LOCKER_KILL_ERROR pid={0} message={1}" -f $lockerPid, $_.Exception.Message)
    }
  }
  else {
    Append-Log ("LOCKER_SKIP pid={0} name={1}" -f $lockerPid, $name)
  }
}

exit 0
