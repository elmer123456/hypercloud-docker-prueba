$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
try {
  docker info *> $null
  if ($LASTEXITCODE -ne 0) { throw "Abre Docker Desktop y espera a que este listo." }
  if (!(Test-Path ".env")) {
    function Nueva-Clave {
      $bytes = New-Object byte[] 32
      $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
      try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
      return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLower()
    }
    $lineas = @(
      "POSTGRES_PASSWORD=$(Nueva-Clave)",
      "JWT_SECRET=$(Nueva-Clave)",
      "TOKEN_ENCRYPTION_KEY=$(Nueva-Clave)"
    )
    Set-Content -Path ".env" -Value $lineas -Encoding ascii
    Write-Host "Se creo .env. Guardalo en un lugar privado y seguro."
  }
  docker compose up --build -d
  if ($LASTEXITCODE -ne 0) { throw "No se pudo iniciar. Revisa los mensajes de Docker." }
  Write-Host "Contenedores iniciados. La primera carga puede tardar. Abre http://localhost:8080"
  Write-Host "Para ver errores: docker compose logs --tail=100"
  Start-Process "http://localhost:8080"
} catch { Write-Host "ERROR: $_" -ForegroundColor Red; exit 1 }
