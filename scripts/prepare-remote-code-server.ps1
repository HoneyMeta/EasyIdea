param(
  [string]$ReferenceRoot = (Join-Path $PSScriptRoot '..\参考项目\code-server-main'),
  [string]$OutputDir = (Join-Path $PSScriptRoot '..\resources\remote-ide')
)

[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
chcp 65001 > $null

$targetName = 'code-server-linux-x64.tar.gz'
$targetPath = Join-Path $OutputDir $targetName

if (Test-Path -LiteralPath $targetPath) {
  Write-Output $targetPath
  exit 0
}

$candidatePatterns = @(
  (Join-Path $ReferenceRoot 'release-standalone\*linux*amd64*.tar.gz'),
  (Join-Path $ReferenceRoot 'release-standalone\*linux*x64*.tar.gz'),
  (Join-Path $ReferenceRoot 'release\*linux*amd64*.tar.gz'),
  (Join-Path $ReferenceRoot 'release\*linux*x64*.tar.gz'),
  (Join-Path $ReferenceRoot 'dist\*linux*amd64*.tar.gz'),
  (Join-Path $ReferenceRoot 'dist\*linux*x64*.tar.gz')
)

$candidate = $null
foreach ($pattern in $candidatePatterns) {
  $match = Get-ChildItem -Path $pattern -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($match) {
    $candidate = $match.FullName
    break
  }
}

if (-not $candidate -and (Test-Path -LiteralPath $ReferenceRoot)) {
  $candidate = Get-ChildItem -Path $ReferenceRoot -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match 'code-server.*linux.*(amd64|x64).*\.tar\.gz$' -or $_.Name -eq $targetName } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -ExpandProperty FullName -First 1
}

if (-not $candidate) {
  $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/coder/code-server/releases/latest' -Headers @{ 'User-Agent' = 'EasyIdea-prepare-remote-code-server' }
  $asset = $release.assets | Where-Object { $_.name -match 'linux-(amd64|x64)\.tar\.gz$' } | Select-Object -First 1
  if (-not $asset) {
    throw "Missing built code-server Linux x64 archive and latest GitHub release does not expose a Linux x64 tar.gz asset."
  }

  New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $targetPath
  Write-Output $targetPath
  exit 0
}

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
Copy-Item -LiteralPath $candidate -Destination $targetPath -Force
Write-Output $targetPath