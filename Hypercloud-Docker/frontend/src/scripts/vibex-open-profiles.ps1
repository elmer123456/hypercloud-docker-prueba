$ErrorActionPreference = 'Stop'

# Hyper Cloud VibeX launcher.
# The app replaces this marker with profile URLs only. Passwords and browser
# cookies are never read, exported, or sent to Hyper Cloud.
$profileJsonBase64 = '__PROFILE_CONFIG_BASE64_VALUE__'
if ($profileJsonBase64 -eq 'NOT_CONFIGURED') {
  throw 'Este lanzador no tiene una configuración. Descárgalo desde VibeX.'
}

function Test-AllowedUrl([string]$value, [string]$provider) {
  try {
    $uri = [System.Uri]::new($value)
    if ($uri.Scheme -ne 'https' -or $uri.UserInfo) { return $false }
    $host = $uri.Host.ToLowerInvariant()
    if ($provider -eq 'NOTION') {
      return $host -eq 'notion.com' -or $host.EndsWith('.notion.com') -or
        $host -eq 'notion.so' -or $host.EndsWith('.notion.so') -or
        $host -eq 'notion.site' -or $host.EndsWith('.notion.site')
    }
    return $host -eq 'github.com' -or $host.EndsWith('.github.com')
  } catch {
    return $false
  }
}

function Quote-Argument([string]$value) {
  return '"' + $value.Replace('"', '\"') + '"'
}

$profiles = [System.Text.Encoding]::UTF8.GetString(
  [System.Convert]::FromBase64String($profileJsonBase64)
) | ConvertFrom-Json
if ($profiles.Count -ne 4) { throw 'La configuración debe incluir cuatro perfiles.' }

$chromeCandidates = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
) | Where-Object { $_ -and (Test-Path $_) }
$chrome = $chromeCandidates | Select-Object -First 1
if (-not $chrome) {
  $command = Get-Command chrome.exe -ErrorAction SilentlyContinue
  if ($command) { $chrome = $command.Source }
}
if (-not $chrome) {
  throw 'No se encontró Google Chrome. Instálalo y vuelve a ejecutar el lanzador.'
}

Add-Type -AssemblyName System.Windows.Forms
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$gap = 8
$tileWidth = [Math]::Max(320, [Math]::Floor(($screen.Width - $gap) / 2))
$tileHeight = [Math]::Max(260, [Math]::Floor(($screen.Height - $gap) / 2))
$root = Join-Path $env:LOCALAPPDATA 'HyperCloud\VibeX'
New-Item -ItemType Directory -Force -Path $root | Out-Null

foreach ($profile in ($profiles | Sort-Object { [int]$_.slot })) {
  $slot = [int]$profile.slot
  if ($slot -lt 1 -or $slot -gt 4) { throw 'Número de perfil no válido.' }
  if (-not (Test-AllowedUrl ([string]$profile.notionUrl) 'NOTION')) {
    throw "El destino de Notion del perfil $slot no es válido. Se acepta HTTPS en notion.com, notion.so o notion.site."
  }
  if (-not (Test-AllowedUrl ([string]$profile.githubUrl) 'GITHUB')) {
    throw "El destino de GitHub del perfil $slot no es válido."
  }

  $column = ($slot - 1) % 2
  $row = [Math]::Floor(($slot - 1) / 2)
  $x = $screen.Left + ($column * ($tileWidth + $gap))
  $y = $screen.Top + ($row * ($tileHeight + $gap))
  $profileDir = Join-Path $root "Chrome-Profile-$slot"
  New-Item -ItemType Directory -Force -Path $profileDir | Out-Null

  $arguments = @(
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--new-window',
    "--user-data-dir=$profileDir",
    "--window-position=$x,$y",
    "--window-size=$tileWidth,$tileHeight",
    [string]$profile.notionUrl,
    [string]$profile.githubUrl
  )
  $argumentLine = ($arguments | ForEach-Object { Quote-Argument $_ }) -join ' '
  Start-Process -FilePath $chrome -ArgumentList $argumentLine
  Start-Sleep -Milliseconds 800
}

Write-Host 'VibeX abrió cuatro perfiles de Chrome en una cuadrícula 2 × 2.'
Write-Host 'Inicia sesión manualmente en cada pestaña; las sesiones quedan separadas por perfil.'
Write-Host 'No se recopilan ni se envían contraseñas.'