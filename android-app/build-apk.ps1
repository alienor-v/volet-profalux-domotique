# Script de compilation locale de VoletProfalux.apk (nécessite JDK 17 + Android SDK + Gradle)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$WebSrc = Join-Path $Root "mobile-app"
$AssetsDst = Join-Path $PSScriptRoot "app\src\main\assets\www"

Write-Host "Synchronisation de l'interface web dans android-app..." -ForegroundColor Cyan
if (Test-Path $AssetsDst) { Remove-Item -Recurse -Force $AssetsDst }
New-Item -ItemType Directory -Force -Path $AssetsDst | Out-Null
foreach ($item in @("index.html","manifest.webmanifest","sw.js","css","js","icons")) {
    Copy-Item -Recurse -Force (Join-Path $WebSrc $item) $AssetsDst
}

if (-not (Get-Command gradle -ErrorAction SilentlyContinue)) {
    Write-Host "Gradle n'est pas installe sur ce PC." -ForegroundColor Yellow
    Write-Host "Option 1 (zero installation) : pousse ce dossier sur GitHub -> Actions -> 'Build Android APK' pour telecharger VoletProfalux.apk."
    Write-Host "Option 2 : ouvre le dossier android-app/ dans Android Studio -> Build -> Build APK(s)."
    exit 1
}

Push-Location $PSScriptRoot
try {
    gradle assembleDebug
    $Apk = Join-Path $PSScriptRoot "app\build\outputs\apk\debug\app-debug.apk"
    $Out = Join-Path $PSScriptRoot "VoletProfalux.apk"
    Copy-Item -Force $Apk $Out
    Write-Host "SUCCES : $Out genere !" -ForegroundColor Green
} finally {
    Pop-Location
}
