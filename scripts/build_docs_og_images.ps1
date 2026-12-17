# Run pnpm run docs:build and pnpm run docs:preview, then pass the preview port.
param(
  [ValidateRange(1, 65535)][int]$Port = 4173,
  [string]$Browser = (Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe').'(default)'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$output = Join-Path $repoRoot 'docs/public/assets'
$base = "http://127.0.0.1:$Port/Track-Studio/"
$pages = @{ zh = $base; en = "${base}en/" }

foreach ($locale in $pages.Keys) {
  $url = $pages[$locale]
  $html = Invoke-WebRequest -UseBasicParsing -Uri $url
  if ($html.Content -notmatch 'class="hero-copy"') {
    throw "Expected the built Track Studio homepage at $url"
  }
  $file = Join-Path $output "og-track-studio-$locale.png"
  $argsList = @(
    '--headless'
    '--hide-scrollbars'
    '--no-first-run'
    '--window-size=1200,630'
    '--force-device-scale-factor=1'
    '--virtual-time-budget=3000'
    "--screenshot=`"$file`""
    $url
  )
  $process = Start-Process -FilePath $Browser -ArgumentList $argsList -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Could not capture $url" }
  Write-Output $file
}
