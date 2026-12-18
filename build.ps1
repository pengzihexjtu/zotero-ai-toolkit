<#
.SYNOPSIS
    Zero-dependency build script for Zotero 7-10 plugins (.xpi).
    Uses .NET System.IO.Compression with forward-slash ZIP entries so Gecko/Zotero loads them reliably on all platforms.
#>
param(
    [ValidateSet("all", "pdf-harvester", "ai-bridge")]
    [string]$Target = "all"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DistDir = Join-Path $RootDir "dist"

if (-not (Test-Path $DistDir)) {
    New-Item -ItemType Directory -Path $DistDir -Force | Out-Null
}

function Build-Xpi {
    param(
        [string]$PluginDirName,
        [string]$OutputPrefix
    )

    $SourceDir = Join-Path $RootDir $PluginDirName
    $ManifestPath = Join-Path $SourceDir "manifest.json"
    if (-not (Test-Path $ManifestPath)) {
        throw "manifest.json not found in $SourceDir"
    }

    $Manifest = Get-Content -Path $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $Version = $Manifest.version
    $OutFile = Join-Path $DistDir "$OutputPrefix-$Version.xpi"

    if (Test-Path $OutFile) {
        Remove-Item -Path $OutFile -Force
    }

    Write-Host "Building $OutputPrefix v$Version ..." -ForegroundColor Cyan

    $FileStream = [System.IO.File]::Open($OutFile, [System.IO.FileMode]::Create)
    $ZipArchive = New-Object System.IO.Compression.ZipArchive($FileStream, [System.IO.Compression.ZipArchiveMode]::Create, $false)

    try {
        $Files = Get-ChildItem -Path $SourceDir -Recurse -File | Where-Object {
            # Exclude auxiliary client helper scripts or dev junk from XPI
            $Rel = $_.FullName.Substring($SourceDir.Length + 1)
            ($Rel -notlike "bridge-clients\*") -and
            ($Rel -notlike ".workbuddy\*") -and
            ($_.Name -ne ".DS_Store") -and
            ($_.Name -ne "Thumbs.db")
        }

        foreach ($File in $Files) {
            # Gecko XPI strictly prefers forward slashes in zip entry paths
            $EntryName = $File.FullName.Substring($SourceDir.Length + 1).Replace('\', '/')
            $Entry = $ZipArchive.CreateEntry($EntryName, [System.IO.Compression.CompressionLevel]::Optimal)
            $EntryStream = $Entry.Open()
            $SrcStream = [System.IO.File]::OpenRead($File.FullName)
            try {
                $SrcStream.CopyTo($EntryStream)
            } finally {
                $SrcStream.Dispose()
                $EntryStream.Dispose()
            }
        }
    } finally {
        $ZipArchive.Dispose()
        $FileStream.Dispose()
    }

    $SizeKB = [math]::Round((Get-Item $OutFile).Length / 1KB, 2)
    Write-Host "  -> Built: $OutFile ($SizeKB KB)" -ForegroundColor Green
}

if ($Target -eq "all" -or $Target -eq "pdf-harvester") {
    Build-Xpi -PluginDirName "zotero-pdf-harvester" -OutputPrefix "zotero-pdf-harvester"
}

if ($Target -eq "all" -or $Target -eq "ai-bridge") {
    Build-Xpi -PluginDirName "zotero-ai-bridge" -OutputPrefix "zotero-ai-bridge"
}

Write-Host "Build completed successfully." -ForegroundColor Green
