<#
.SYNOPSIS
    Umbra for Windows against a Jellyfin server, with the whole app: signs in, walks every screen, opens a movie and
    a series and plays the first movie (the developer self-test, --selftest-jellyfin).

.DESCRIPTION
    The server and the user come from JELLYFIN_URL, JELLYFIN_USER and JELLYFIN_PASSWORD; the app reads them itself
    (env:NAME arguments), so the password is not on the command line. It runs with its own data folder (UMBRA_HOME)
    and without downloads: your accounts, favourites and settings of Umbra are not touched, and no movie is copied.
    Screenshots and report.txt in tests\windows\out\jellyfin. Exit code 3 without a server.
#>
param(
    # Umbra.exe to run; by default the one of the Debug build.
    [string]$Exe = (Join-Path $PSScriptRoot '..\..\src\Umbra.App\bin\Debug\net9.0-windows\win-x64\Umbra.exe'),
    [int]$TimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
if (-not $env:JELLYFIN_URL -or -not $env:JELLYFIN_USER) {
    Write-Host 'Sin servidor Jellyfin: define JELLYFIN_URL, JELLYFIN_USER y JELLYFIN_PASSWORD.' -ForegroundColor Yellow
    exit 3
}
if (-not (Test-Path $Exe)) { throw "No está $Exe. Compila antes la solución (dotnet build Umbra.sln)." }

$out = Join-Path $PSScriptRoot 'out\jellyfin'
$dataDir = Join-Path $PSScriptRoot 'out\datos'
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
if (Test-Path $dataDir) { Remove-Item $dataDir -Recurse -Force }
New-Item -ItemType Directory -Force $out, $dataDir | Out-Null

$env:UMBRA_HOME = $dataDir
$env:UMBRA_SELFTEST_DOWNLOADS = '0'
try {
    $process = Start-Process -FilePath $Exe -PassThru -WindowStyle Hidden -ArgumentList @(
        '--selftest-jellyfin', 'env:JELLYFIN_URL', 'env:JELLYFIN_USER', 'env:JELLYFIN_PASSWORD', "`"$out`"", '1600x900')
    if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
        $process.Kill()
        Write-Host "La autoprueba no terminó en $TimeoutSeconds s." -ForegroundColor Red
        exit 1
    }
} finally {
    Remove-Item Env:UMBRA_HOME, Env:UMBRA_SELFTEST_DOWNLOADS -ErrorAction SilentlyContinue
}

$reportFile = Join-Path $out 'report.txt'
if (-not (Test-Path $reportFile)) {
    Write-Host 'La autoprueba no dejó report.txt.' -ForegroundColor Red
    exit 1
}
$report = Get-Content $reportFile -Encoding UTF8
$report | ForEach-Object { Write-Host "  $_" }

$problems = @()
if (-not ($report -match '^RESULTADO: completado')) { $problems += 'la autoprueba no llegó al final' }
$report | Where-Object { $_ -match '^FALLO' } | ForEach-Object { $problems += $_ }
$library = $report | Where-Object { $_ -match '^biblioteca:' } | Select-Object -First 1
if ($library -and $library -match 'pelis=0 .*series=0 ') { $problems += 'la biblioteca está vacía' }
if ($library -and $library -notmatch 'pelis=0 ') {
    if (-not ($report -match '^reproducción película 1: OK')) { $problems += 'la primera película no se reproduce' }
    if (-not ($report -match '^ficha película: ')) { $problems += 'no se abre la ficha de la película' }
}
if ($library -and $library -notmatch 'series=0 ' -and -not ($report -match '^ficha serie: .*episodios=[1-9]')) {
    $problems += 'la serie no tiene episodios'
}

Write-Host "Capturas en $out"
if ($problems.Count -gt 0) {
    $problems | ForEach-Object { Write-Host "  ✖ $_" -ForegroundColor Red }
    exit 1
}
Write-Host 'Jellyfin funciona en Windows.' -ForegroundColor Green
exit 0
