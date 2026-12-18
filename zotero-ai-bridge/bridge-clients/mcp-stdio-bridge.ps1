<#
.SYNOPSIS
    Zero-dependency Windows PowerShell stdio-to-HTTP MCP bridge for Zotero AI Bridge.
    Use this ONLY for MCP clients that support stdio transport but not Streamable HTTP MCP directly.
#>
param(
    [string]$Endpoint = "http://127.0.0.1:23119/zotero-ai/mcp",
    [string]$Token = $env:ZOTERO_AI_TOKEN
)

$ErrorActionPreference = "SilentlyContinue"
[Console]::InputEncoding  = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Net.Http
$Client = New-Object System.Net.Http.HttpClient
$Client.Timeout = [TimeSpan]::FromSeconds(120)

if (-not [string]::IsNullOrWhiteSpace($Token)) {
    $Client.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", $Token)
}

$Stdin = [Console]::In
$Stdout = [Console]::Out

while ($null -ne ($Line = $Stdin.ReadLine())) {
    if ([string]::IsNullOrWhiteSpace($Line)) {
        continue
    }

    try {
        $Content = New-Object System.Net.Http.StringContent($Line, [System.Text.Encoding]::UTF8, "application/json")
        $Response = $Client.PostAsync($Endpoint, $Content).GetAwaiter().GetResult()
        $StatusCode = [int]$Response.StatusCode
        $Body = $Response.Content.ReadAsStringAsync().GetAwaiter().GetResult()

        if ($StatusCode -ne 202 -and -not [string]::IsNullOrWhiteSpace($Body)) {
            $Stdout.WriteLine($Body.Trim())
            $Stdout.Flush()
        }
    } catch {
        # Return JSON-RPC error if Zotero is not running or unreachable
        $IdVal = $null
        try {
            $Parsed = $Line | ConvertFrom-Json
            $IdVal = $Parsed.id
        } catch {}

        if ($null -ne $IdVal) {
            $ErrObj = @{
                jsonrpc = "2.0"
                id = $IdVal
                error = @{
                    code = -32000
                    message = "无法连接本地 Zotero AI Bridge ($Endpoint)，请确认 Zotero 正在运行且插件已启用：$($_.Exception.Message)"
                }
            } | ConvertTo-Json -Compress -Depth 6
            $Stdout.WriteLine($ErrObj)
            $Stdout.Flush()
        }
    }
}
