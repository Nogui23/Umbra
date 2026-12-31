<#
.SYNOPSIS
    Quality checks of Umbra: Windows, Android / Fire TV and Samsung TV. Run it before every release.

.DESCRIPTION
    windows   Builds the solution (also the XAML of the app) and runs tests/Umbra.Core.Tests: sources, guide,
              downloads, audio and subtitle languages, the English of every text, the cases shared with Android, and
              Jellyfin (against the simulated server, or yours with -Jellyfin).
    web       tests/web: the interface of the Android app starts in a simulated browser and fits every screen (TV,
              tablet, phone, notch, navigation bar, keyboard); ES2017 syntax for old TVs; English of every text;
              same answers as Windows for the shared cases.
    android   Builds the debug APK and runs Android lint (calls that do not exist on Android 5.1, among others).
    device    With -Device: installs the debug APK on the connected emulator or device and checks the interface on
              phone, tablet and TV screen sizes (tests/android/device-layout.mjs). Screenshots in tests/android/out.
    jellyfin  With -Jellyfin: the whole Windows app against Jellyfin (signs in, walks every screen, plays a movie;
              tests/windows/jellyfin.ps1) and, with an emulator or device connected, the Android app too
              (tests/android/jellyfin.mjs).

    Jellyfin: with -Jellyfin and JELLYFIN_URL, JELLYFIN_USER and JELLYFIN_PASSWORD defined (for this window or for
    your Windows user), the tests use your server; they only read and play a few seconds, and leave no account behind.
    Otherwise they use tests/jellyfin/fake-server.mjs, a small server that answers like Jellyfin.

.EXAMPLE
    .\test.ps1
.EXAMPLE
    .\test.ps1 -Device
.EXAMPLE
    .\test.ps1 -Jellyfin
.EXAMPLE
    .\test.ps1 -Only web
#>
param(
    # Also check on the connected Android emulator or device.
    [switch]$Device,
    # Also the whole apps (Windows and, with a device connected, Android) against Jellyfin.
    [switch]$Jellyfin,
    # Run only these parts: windows, web, android, device, jellyfin.
    [string[]]$Only = @()
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$results = New-Object System.Collections.Generic.List[object]
$script:skipped = $null

function Test-Wanted([string]$name) {
    if ($Only.Count -gt 0) { return $Only -contains $name }
    if ($name -eq 'device') { return [bool]$Device }
    if ($name -eq 'jellyfin') { return [bool]$Jellyfin }
    return $true
}

function Invoke-Step([string]$name, [scriptblock]$body) {
    Write-Host ""
    Write-Host "==== $name ====" -ForegroundColor Cyan
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    $ok = $true
    $script:skipped = $null
    try {
        & $body
        if ($LASTEXITCODE -ne 0) { $ok = $false }
    } catch {
        Write-Host $_ -ForegroundColor Red
        $ok = $false
    }
    $state = if ($script:skipped) { 'OMITIDO' } elseif ($ok) { 'OK' } else { 'FALLO' }
    if ($script:skipped) { Write-Host $script:skipped -ForegroundColor Yellow }
    $results.Add([pscustomobject]@{ Parte = $name; Resultado = $state; Segundos = [int]$watch.Elapsed.TotalSeconds })
}

function Skip-Step([string]$reason) {
    $script:skipped = $reason
    $global:LASTEXITCODE = 0
}

function Assert-Command([string]$command, [string]$hint) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "Falta $command. $hint" }
}

# ----- Jellyfin: your server (with -Jellyfin) or the simulated one -----

$jellyfinNames = 'JELLYFIN_URL', 'JELLYFIN_USER', 'JELLYFIN_PASSWORD'
$savedJellyfin = @{}
foreach ($n in $jellyfinNames) { $savedJellyfin[$n] = [Environment]::GetEnvironmentVariable($n, 'Process') }
$fakeServer = $null

function Get-JellyfinVariable([string]$name) {
    $v = [Environment]::GetEnvironmentVariable($name, 'Process')
    if (-not $v) { $v = [Environment]::GetEnvironmentVariable($name, 'User') }
    return $v
}

$useOwnServer = $false
if ($Jellyfin -or ($Only -contains 'jellyfin')) {
    $useOwnServer = [bool]((Get-JellyfinVariable 'JELLYFIN_URL') -and (Get-JellyfinVariable 'JELLYFIN_USER'))
}
$needsJellyfin = (Test-Wanted 'windows') -or (Test-Wanted 'jellyfin')

if ($needsJellyfin) {
    if ($useOwnServer) {
        foreach ($n in $jellyfinNames) { Set-Item "Env:$n" (Get-JellyfinVariable $n) }
        Write-Host "Jellyfin: tu servidor ($env:JELLYFIN_URL, usuario $env:JELLYFIN_USER)." -ForegroundColor Cyan
    } else {
        Assert-Command 'node' 'Instala Node.js 22 o posterior.'
        $port = 8097
        $fakeServer = Start-Process -FilePath (Get-Command node).Source -PassThru -WindowStyle Hidden `
            -ArgumentList @("`"$(Join-Path $root 'tests\jellyfin\fake-server.mjs')`"", $port)
        $env:JELLYFIN_URL = "http://localhost:$port"
        $env:JELLYFIN_USER = 'prueba'
        $env:JELLYFIN_PASSWORD = 'clave'
        Start-Sleep -Milliseconds 800
        if ($Jellyfin) {
            Write-Host 'Jellyfin: servidor simulado (define JELLYFIN_URL, JELLYFIN_USER y JELLYFIN_PASSWORD para usar el tuyo).' -ForegroundColor Yellow
        }
    }
}

try {
    if (Test-Wanted 'windows') {
        Invoke-Step 'Windows (.NET)' {
            Assert-Command 'dotnet' 'Instala el SDK de .NET 9.'
            dotnet build (Join-Path $root 'Umbra.sln') -c Debug --nologo -v quiet
            if ($LASTEXITCODE -ne 0) { return }
            dotnet test (Join-Path $root 'tests\Umbra.Core.Tests') -c Debug --no-build --nologo
        }
    }

    if (Test-Wanted 'web') {
        Invoke-Step 'Interfaz web (Android / Fire TV / Samsung TV)' {
            Assert-Command 'node' 'Instala Node.js 22 o posterior.'
            Push-Location (Join-Path $root 'tests\web')
            try {
                if (-not (Test-Path 'node_modules')) {
                    npm ci --no-audit --no-fund
                    if ($LASTEXITCODE -ne 0) { return }
                }
                npm test --silent
            } finally {
                Pop-Location
            }
        }
    }

    if ((Test-Wanted 'android') -or (Test-Wanted 'device') -or (Test-Wanted 'jellyfin')) {
        Invoke-Step 'Android (compilación y lint)' {
            Push-Location (Join-Path $root 'android')
            try {
                .\gradlew.bat assembleDebug lintDebug --console=plain -q
                if ($LASTEXITCODE -ne 0) {
                    Write-Host 'Informe de lint: android\app\build\reports\lint-results-debug.html' -ForegroundColor Yellow
                }
            } finally {
                Pop-Location
            }
        }
    }

    if (Test-Wanted 'device') {
        Invoke-Step 'Android en el emulador o dispositivo' {
            Assert-Command 'node' 'Instala Node.js 22 o posterior.'
            node (Join-Path $root 'tests\android\device-layout.mjs')
        }
    }

    if (Test-Wanted 'jellyfin') {
        Invoke-Step 'Jellyfin en la app de Windows' {
            if (-not (Test-Wanted 'windows')) {
                dotnet build (Join-Path $root 'Umbra.sln') -c Debug --nologo -v quiet
                if ($LASTEXITCODE -ne 0) { return }
            }
            & (Join-Path $root 'tests\windows\jellyfin.ps1')
        }
        Invoke-Step 'Jellyfin en la app de Android' {
            node (Join-Path $root 'tests\android\jellyfin.mjs')
            if ($LASTEXITCODE -eq 2) { Skip-Step 'Sin emulador ni dispositivo Android conectado.' }
        }
    }
} finally {
    if ($fakeServer -and -not $fakeServer.HasExited) { Stop-Process -Id $fakeServer.Id -Confirm:$false -ErrorAction SilentlyContinue }
    foreach ($n in $jellyfinNames) { [Environment]::SetEnvironmentVariable($n, $savedJellyfin[$n], 'Process') }
}

Write-Host ""
$results | Format-Table -AutoSize | Out-String | Write-Host
$failed = @($results | Where-Object { $_.Resultado -eq 'FALLO' })
if ($failed.Count -gt 0) {
    Write-Host "Han fallado $($failed.Count) parte(s)." -ForegroundColor Red
    exit 1
}
if ($Only.Count -eq 0 -and -not ($Device -and $Jellyfin)) {
    Write-Host 'Todo correcto. Con el emulador abierto, .\test.ps1 -Device -Jellyfin lo prueba también en Android y con Jellyfin.' -ForegroundColor Green
} else {
    Write-Host 'Todo correcto.' -ForegroundColor Green
}
