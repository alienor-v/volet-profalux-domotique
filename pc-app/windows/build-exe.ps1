<#
.SYNOPSIS
    Compile l'application PC Windows VoletProfalux.exe avec le compilateur natif .NET Framework (csc.exe).
.DESCRIPTION
    Compile pc-app/windows/Program.cs en executable autonome Windows (winexe).
    Si le dossier ..\..\mobile-app existe, tous ses fichiers web (HTML, CSS, JS, icones, manifest)
    sont automatiquement embarques en tant que ressources .NET pour que VoletProfalux.exe fonctionne
    meme s'il est copie seul sur le Bureau.
#>
[CmdletBinding()]
param(
    [string]$OutputPath = "",
    [string]$MobileAppDir = ""
)

$ErrorActionPreference = "Stop"

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Definition }
if ([string]::IsNullOrWhiteSpace($OutputPath)) {
    $OutputPath = Join-Path $ScriptDir "VoletProfalux.exe"
}
if ([string]::IsNullOrWhiteSpace($MobileAppDir)) {
    $MobileAppDir = Join-Path $ScriptDir "..\..\mobile-app"
}

Write-Host "=== Compilation de VoletProfalux.exe ===" -ForegroundColor Cyan

# 1. Localisation du compilateur csc.exe integre a Windows
$cscCandidates = @(
    "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)

$cscPath = $null
foreach ($candidate in $cscCandidates) {
    if (Test-Path $candidate) {
        $cscPath = $candidate
        break
    }
}

if (-not $cscPath) {
    Write-Error "Compilateur C# (.NET Framework 4.x csc.exe) introuvable sur cette machine."
    exit 1
}

$sourceFile = Join-Path $ScriptDir "Program.cs"
if (-not (Test-Path $sourceFile)) {
    Write-Error "Fichier source introuvable : $sourceFile"
    exit 1
}

Write-Host "Compilateur : $cscPath"
Write-Host "Source      : $sourceFile"
Write-Host "Sortie      : $OutputPath"

# 2. Construction des arguments de compilation dans un fichier reponse (.rsp)
$rspArgs = New-Object System.Collections.Generic.List[string]
$rspArgs.Add("/nologo")
$rspArgs.Add("/target:winexe")
$rspArgs.Add("/optimize+")
$rspArgs.Add("/codepage:65001")
$rspArgs.Add("/utf8output")
$rspArgs.Add("/out:`"$OutputPath`"")
$iconFile = Join-Path $ScriptDir "app.ico"
if (Test-Path $iconFile) {
    $rspArgs.Add("/win32icon:`"$iconFile`"")
    Write-Host "Icone Win32 : $iconFile" -ForegroundColor Green
}
$rspArgs.Add("/reference:System.dll")
$rspArgs.Add("/reference:System.Core.dll")
$rspArgs.Add("/reference:System.Windows.Forms.dll")
$rspArgs.Add("/reference:System.Drawing.dll")
$rspArgs.Add("/reference:System.Net.Http.dll")

# 3. Embarquement automatique des ressources web de ..\..\mobile-app
$embeddedCount = 0
if (Test-Path $MobileAppDir) {
    $resolvedMobileDir = (Resolve-Path $MobileAppDir).Path
    $baseUri = New-Object System.Uri(($resolvedMobileDir.TrimEnd('\') + '\'))

    $assetFiles = Get-ChildItem -Path $resolvedMobileDir -File -Recurse | Where-Object {
        $_.Name -ne ".DS_Store" -and
        $_.Name -ne "Thumbs.db" -and
        $_.FullName -notmatch "\\\.git\\"
    }

    foreach ($file in $assetFiles) {
        $fileUri = New-Object System.Uri($file.FullName)
        $relPath = [System.Uri]::UnescapeDataString($baseUri.MakeRelativeUri($fileUri).ToString())
        $resourceId = "mobile-app/$relPath"
        $rspArgs.Add("/resource:`"$($file.FullName)`",$resourceId")
        $embeddedCount++
    }

    Write-Host "Assets web embarques depuis $resolvedMobileDir : $embeddedCount fichier(s)" -ForegroundColor Green
} else {
    Write-Host "Avertissement : dossier $MobileAppDir introuvable (compilation en mode autonome de secours)." -ForegroundColor Yellow
}

$rspArgs.Add("`"$sourceFile`"")

# 4. Ecriture du fichier .rsp et execution de csc.exe
$rspFile = Join-Path ([System.IO.Path]::GetTempPath()) ("volet-profalux-csc-" + [Guid]::NewGuid().ToString("N") + ".rsp")
try {
    $utf8WithBom = New-Object System.Text.UTF8Encoding($true)
    [System.IO.File]::WriteAllLines($rspFile, $rspArgs.ToArray(), $utf8WithBom)

    $output = & $cscPath "@$rspFile" 2>&1
    $exitCode = $LASTEXITCODE

    if ($output) {
        $output | ForEach-Object { Write-Host $_ }
    }

    if ($exitCode -ne 0) {
        Write-Error "Echec de la compilation (code $exitCode)."
        exit $exitCode
    }
}
finally {
    if (Test-Path $rspFile) {
        Remove-Item $rspFile -Force -ErrorAction SilentlyContinue
    }
}

if (Test-Path $OutputPath) {
    $sizeKb = [Math]::Round((Get-Item $OutputPath).Length / 1KB, 1)
    Write-Host ""
    Write-Host "SUCCES : $OutputPath genere ($sizeKb Ko, $embeddedCount ressource(s) web embarquee(s))." -ForegroundColor Green
    exit 0
} else {
    Write-Error "L'executable $OutputPath n'a pas ete cree."
    exit 1
}
