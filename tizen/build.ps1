<#
.SYNOPSIS
    Packages Umbra for Samsung TV (Tizen) as a signed .wgt and, optionally, installs it on the TV.

.DESCRIPTION
    The version of the package is the one of Directory.Build.props, at the root of the repository (the same as the
    Windows and Android apps): it is written into the copy of config.xml that goes into the package.

    Works with either of the two Samsung toolchains:
      - the "Tizen" extension for Visual Studio Code (tools under %USERPROFILE%\.tizen-extension-platform), or
      - Tizen Studio with the "TV Extensions" and "Samsung Certificate Extension" packages.
    Both need a Samsung certificate profile that includes your TV (see README.md).

.EXAMPLE
    .\build.ps1
    Creates tizen\dist\Umbra.wgt signed with the active certificate profile.

.EXAMPLE
    .\build.ps1 -TvIp 192.168.1.50
    Also installs it on the TV at that address (developer mode must be on) and starts it.

.EXAMPLE
    .\build.ps1 -CertProfile MiTele -TvIp 192.168.1.50 -TizenStudio D:\tizen-studio
#>
param(
    [string]$CertProfile = '',
    [string]$TvIp = '',
    [string]$TizenStudio = ''
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$appId = 'UmbraIPTV0.Umbra'

# ----- Find the tools: Tizen Studio (tizen.bat) or the VS Code extension (tz.exe) -----
$tizen = $null; $tz = $null; $sdb = $null; $profiles = $null

$studio = @($TizenStudio, $env:TIZEN_STUDIO_HOME, 'C:\tizen-studio', "$env:USERPROFILE\tizen-studio", 'D:\tizen-studio') |
    Where-Object { $_ -and (Test-Path (Join-Path $_ 'tools\ide\bin\tizen.bat')) } | Select-Object -First 1
if ($studio) {
    $tizen = Join-Path $studio 'tools\ide\bin\tizen.bat'
    $sdb = Join-Path $studio 'tools\sdb.exe'
    Write-Host "Tizen Studio: $studio"
}
else {
    $sdk = @($TizenStudio, "$env:USERPROFILE\.tizen-extension-platform\server\sdktools") |
        Where-Object { $_ -and (Test-Path (Join-Path $_ 'data\tools\tizen-core\tz.exe')) } | Select-Object -First 1
    if (-not $sdk) {
        throw 'No se encuentran las herramientas de Tizen. Instala la extension "Tizen" de VS Code o Tizen Studio, o indica la carpeta con -TizenStudio.'
    }
    $tz = Join-Path $sdk 'data\tools\tizen-core\tz.exe'
    $sdb = Join-Path $sdk 'data\tools\sdb.exe'
    $profiles = Join-Path $sdk 'sdk-data\profile\profiles.xml'
    Write-Host "Extension Tizen de VS Code: $sdk"
}

# ----- Copy only the files of the app to a clean folder -----
$dist = Join-Path $here 'dist'
$stage = Join-Path $dist 'stage'
$out = Join-Path $dist 'Umbra.wgt'
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage -Confirm:$false }
New-Item -ItemType Directory -Force $stage | Out-Null
foreach ($item in 'config.xml', 'index.html', 'icon.png', 'css', 'js') {
    Copy-Item -Recurse (Join-Path $here $item) $stage
}

# ----- Version: the one of Directory.Build.props (Tizen wants three numbers: major.minor.patch) -----
$props = Join-Path (Split-Path -Parent $here) 'Directory.Build.props'
if (-not (Test-Path $props)) { throw "No se encuentra $props (la version de Umbra)." }
$m = [regex]::Match((Get-Content $props -Raw), '<Version>\s*(\d+)\.(\d+)(?:\.(\d+))?[^<]*</Version>')
if (-not $m.Success) { throw "No se encuentra <Version> en $props." }
$patch = if ($m.Groups[3].Success) { $m.Groups[3].Value } else { '0' }
$version = '{0}.{1}.{2}' -f [int]$m.Groups[1].Value, [int]$m.Groups[2].Value, [int]$patch
$configPath = Join-Path $stage 'config.xml'
$config = [IO.File]::ReadAllText($configPath)
$config = [regex]::Replace($config, '(<widget\b[^>]*?\sversion=")[^"]*(")', "`${1}$version`${2}", 'Singleline')
[IO.File]::WriteAllText($configPath, $config, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Version: $version"

# ----- Package and sign -----
if ($tizen) {
    $packArgs = @('package', '-t', 'wgt')
    if ($CertProfile) { $packArgs += @('-s', $CertProfile) }
    $packArgs += @('--', $stage)
    & $tizen @packArgs
    if ($LASTEXITCODE -ne 0) { throw 'El empaquetado ha fallado. Revisa el perfil de certificado en Certificate Manager.' }
    $wgt = Get-ChildItem $stage -Filter *.wgt | Select-Object -First 1
    if (-not $wgt) { throw 'No se ha generado el archivo .wgt.' }
    Move-Item -Force $wgt.FullName $out
}
else {
    if (-not $CertProfile) {
        if (-not (Test-Path $profiles)) { throw 'No hay ningun perfil de certificado. Crealo en el Certificate Manager de la extension (tipo Samsung, TV).' }
        $CertProfile = ([xml](Get-Content $profiles -Raw)).profiles.active
        if (-not $CertProfile) { throw 'No hay un perfil de certificado activo. Marcalo en el Certificate Manager o usa -CertProfile.' }
    }
    # tz has no "package a folder" command for plain web apps: zip the files and let it sign the zip.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $raw = Join-Path $dist 'unsigned.wgt'
    if (Test-Path $raw) { Remove-Item -Force $raw -Confirm:$false }
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $raw)
    if (Test-Path $out) { Remove-Item -Force $out -Confirm:$false }
    & $tz pack -t wgt -s $CertProfile -b $raw -o $out $dist
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $out)) { throw "No se ha podido firmar el paquete con el perfil '$CertProfile'." }
    Remove-Item -Force $raw -Confirm:$false
}
Write-Host "Paquete creado: $out"

# ----- Install on the TV -----
if ($TvIp) {
    $target = if ($TvIp -match ':\d+$') { $TvIp } else { "${TvIp}:26101" }
    & $sdb connect $target
    if ($LASTEXITCODE -ne 0) { throw "No se pudo conectar con la tele en $target. Comprueba el modo desarrollador y la IP del PC configurada en la tele." }
    if ($tizen) {
        & $tizen install -n 'Umbra.wgt' -s $target -- $dist
        $ok = $LASTEXITCODE -eq 0
        if ($ok) { & $tizen run -p $appId -s $target }
    }
    else {
        # "tz install" first runs an uninstall command that older TVs (Tizen 5.0) do not have, so the package is
        # copied and installed directly. Installing over the app keeps its data while the certificate is the same.
        $remote = '/home/owner/share/tmp/sdk_tools/Umbra.wgt'
        & $sdb -s $target push $out $remote | Out-Null
        $log = (& $sdb -s $target shell 0 vd_appinstall $appId $remote | Out-String)
        Write-Host $log
        $ok = $log -match 'install completed' -or ($log -notmatch 'install failed' -and $log -match 'installing\[100\]')
        if ($log -match 'different certificate') {
            throw 'La tele ya tiene Umbra firmada con otro certificado. Borrala en la tele (Apps -> Ajustes -> Umbra -> Eliminar) y vuelve a ejecutar el script.'
        }
        if ($ok) { & $sdb -s $target shell 0 was_execute $appId }
    }
    if (-not $ok) {
        $duid = (& $sdb -s $target shell 0 getduid | Out-String).Trim()
        throw "La instalacion ha fallado. Lo mas habitual: el certificado no incluye el DUID de esta tele ($duid). Crea de nuevo el certificado Samsung con ese DUID."
    }
    Write-Host 'Umbra instalada. La encontraras en Apps de la tele.'
}
