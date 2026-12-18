<#
.SYNOPSIS
    Zero-dependency Markdown/HTML to Academic PDF renderer using Microsoft Edge or Google Chrome headless mode.
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File render-pdf.ps1 -InputPath report.md -OutputPath report.pdf -Title "核查报告"
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$InputPath,
    [Parameter(Mandatory = $true)]
    [string]$OutputPath,
    [string]$Title = "Document"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $InputPath)) {
    throw "Input file not found: $InputPath"
}

$BrowserPaths = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Google\Chrome\Application\chrome.exe",
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
)
$Browser = $BrowserPaths | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Browser) {
    throw "Neither Microsoft Edge nor Google Chrome was found for headless PDF export."
}

$RawContent = [System.IO.File]::ReadAllText((Resolve-Path $InputPath).Path, [System.Text.UTF8Encoding]::new($false))
$Ext = [System.IO.Path]::GetExtension($InputPath).ToLowerInvariant()

function Escape-Html([string]$s) {
    if ($null -eq $s) { return "" }
    return $s.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;')
}

function Format-Inline([string]$s) {
    $h = Escape-Html $s
    # Inline code
    $h = [regex]::Replace($h, '`([^`]+)`', '<code>$1</code>')
    # Bold
    $h = [regex]::Replace($h, '\*\*(.+?)\*\*', '<strong>$1</strong>')
    # Links [text](url)
    $h = [regex]::Replace($h, '\[([^\]]+)\]\((https?://[^\s)]+|zotero://[^\s)]+)\)', '<a href="$2">$1</a>')
    return $h
}

function Convert-MarkdownToHtmlBody([string]$md) {
    $lines = $md -split "\r?\n"
    $sb = New-Object System.Text.StringBuilder
    $inUl = $false
    $inOl = $false
    $inTable = $false
    $tableHeaderDone = $false

    function Close-Lists {
        if ($script:inUl) { [void]$sb.AppendLine("</ul>"); $script:inUl = $false }
        if ($script:inOl) { [void]$sb.AppendLine("</ol>"); $script:inOl = $false }
    }
    function Close-Table {
        if ($script:inTable) { [void]$sb.AppendLine("</tbody></table>"); $script:inTable = $false; $script:tableHeaderDone = $false }
    }

    $script:inUl = $false
    $script:inOl = $false
    $script:inTable = $false
    $script:tableHeaderDone = $false

    foreach ($rawLine in $lines) {
        $line = $rawLine.TrimEnd()
        $trimmed = $line.Trim()

        if ([string]::IsNullOrWhiteSpace($trimmed)) {
            Close-Lists
            Close-Table
            continue
        }

        if ($trimmed -match '^---+$') {
            Close-Lists
            Close-Table
            [void]$sb.AppendLine("<hr/>")
            continue
        }

        # Headings
        if ($trimmed -match '^(#{1,4})\s+(.+)$') {
            Close-Lists
            Close-Table
            $lvl = $Matches[1].Length
            $txt = Format-Inline $Matches[2]
            [void]$sb.AppendLine("<h$lvl>$txt</h$lvl>")
            continue
        }

        # Blockquote
        if ($trimmed -match '^>\s?(.*)$') {
            Close-Lists
            Close-Table
            $txt = Format-Inline $Matches[1]
            [void]$sb.AppendLine("<blockquote>$txt</blockquote>")
            continue
        }

        # Markdown Table
        if ($trimmed -match '^\|(.+)\|$') {
            Close-Lists
            $cells = ($Matches[1] -split '\|') | ForEach-Object { $_.Trim() }
            if ($cells -join '' -match '^[:\-\s]+$') {
                continue
            }
            if (-not $script:inTable) {
                $script:inTable = $true
                $script:tableHeaderDone = $false
                [void]$sb.AppendLine("<table><thead><tr>")
                foreach ($c in $cells) { [void]$sb.AppendLine("<th>$(Format-Inline $c)</th>") }
                [void]$sb.AppendLine("</tr></thead><tbody>")
                $script:tableHeaderDone = $true
            } else {
                [void]$sb.AppendLine("<tr>")
                foreach ($c in $cells) { [void]$sb.AppendLine("<td>$(Format-Inline $c)</td>") }
                [void]$sb.AppendLine("</tr>")
            }
            continue
        } else {
            Close-Table
        }

        # Unordered list
        if ($trimmed -match '^[-*]\s+(.+)$') {
            if ($script:inOl) { [void]$sb.AppendLine("</ol>"); $script:inOl = $false }
            if (-not $script:inUl) { [void]$sb.AppendLine("<ul>"); $script:inUl = $true }
            [void]$sb.AppendLine("<li>$(Format-Inline $Matches[1])</li>")
            continue
        }

        # Ordered list
        if ($trimmed -match '^\d+\.\s+(.+)$') {
            if ($script:inUl) { [void]$sb.AppendLine("</ul>"); $script:inUl = $false }
            if (-not $script:inOl) { [void]$sb.AppendLine("<ol>"); $script:inOl = $true }
            [void]$sb.AppendLine("<li>$(Format-Inline $Matches[1])</li>")
            continue
        }

        Close-Lists
        [void]$sb.AppendLine("<p>$(Format-Inline $trimmed)</p>")
    }

    Close-Lists
    Close-Table
    return $sb.ToString()
}

$OutFullPath = [System.IO.Path]::GetFullPath($OutputPath)
$OutDir = [System.IO.Path]::GetDirectoryName($OutFullPath)
if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$TempHtml = Join-Path ([System.IO.Path]::GetTempPath()) ("zotero_skill_render_" + [Guid]::NewGuid().ToString("N") + ".html")

if ($Ext -eq ".html" -or $Ext -eq ".htm") {
    [System.IO.File]::WriteAllText($TempHtml, $RawContent, [System.Text.UTF8Encoding]::new($false))
} else {
    $BodyHtml = Convert-MarkdownToHtmlBody $RawContent
    $FullHtml = @"
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>$(Escape-Html $Title)</title>
<style>
  @page {
    size: A4;
    margin: 20mm 18mm 20mm 18mm;
  }
  body {
    font-family: "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif;
    font-size: 10.5pt;
    line-height: 1.72;
    color: #1f2937;
    margin: 0;
  }
  h1 {
    font-size: 18pt;
    color: #0f172a;
    border-bottom: 2px solid #2563eb;
    padding-bottom: 8px;
    margin: 0 0 14px 0;
  }
  h2 {
    font-size: 13.5pt;
    color: #1e3a8a;
    border-left: 4px solid #2563eb;
    padding-left: 10px;
    margin: 20px 0 10px 0;
    page-break-after: avoid;
  }
  h3 {
    font-size: 11.2pt;
    color: #0f172a;
    background: #f1f5f9;
    padding: 5px 10px;
    border-radius: 4px;
    margin: 14px 0 6px 0;
    page-break-after: avoid;
  }
  p { margin: 6px 0; text-align: justify; }
  ul, ol { margin: 5px 0 8px 0; padding-left: 22px; }
  li { margin: 3px 0; }
  blockquote {
    margin: 8px 0;
    padding: 8px 12px;
    border-left: 3px solid #3b82f6;
    background: #f8fafc;
    color: #334155;
    font-size: 9.8pt;
  }
  code {
    font-family: Consolas, "Courier New", monospace;
    font-size: 9.2pt;
    background: #f1f5f9;
    padding: 1px 4px;
    border-radius: 3px;
    color: #0f172a;
  }
  hr { border: none; border-top: 1px solid #cbd5e1; margin: 14px 0; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 10px 0 14px 0;
    font-size: 9.2pt;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 6px 8px;
    text-align: left;
    vertical-align: top;
  }
  th { background: #eff6ff; color: #1e3a8a; font-weight: 600; }
  tr { page-break-inside: avoid; }
  a { color: #2563eb; text-decoration: none; word-break: break-all; }
</style>
</head>
<body>
$BodyHtml
</body>
</html>
"@
    [System.IO.File]::WriteAllText($TempHtml, $FullHtml, [System.Text.UTF8Encoding]::new($false))
}

try {
    $FileUri = ([System.Uri]$TempHtml).AbsoluteUri
    $ArgsList = @(
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--print-to-pdf=$OutFullPath",
        "--print-to-pdf-no-header",
        $FileUri
    )
    $Proc = Start-Process -FilePath $Browser -ArgumentList $ArgsList -NoNewWindow -Wait -PassThru
    if (-not (Test-Path $OutFullPath) -or (Get-Item $OutFullPath).Length -lt 1024) {
        # Fallback for older Chromium headless flag
        $ArgsList[0] = "--headless"
        $Proc = Start-Process -FilePath $Browser -ArgumentList $ArgsList -NoNewWindow -Wait -PassThru
    }
    if (-not (Test-Path $OutFullPath) -or (Get-Item $OutFullPath).Length -lt 1024) {
        throw "PDF rendering failed; output file missing or too small: $OutFullPath"
    }
    $SizeKB = [math]::Round((Get-Item $OutFullPath).Length / 1KB, 2)
    Write-Host "[PDF OK] $OutFullPath ($SizeKB KB)"
} finally {
    Remove-Item $TempHtml -Force -ErrorAction SilentlyContinue
}
