# QuantAgent workspace launcher. No persistent key in the repository or in the URL.
param([switch]$Check,[switch]$ChangeKey)
$ErrorActionPreference = "Stop"
$root = "https://quantagent-374628-9-1301361865.sh.run.tcloudbase.com"
$vault = Join-Path (Split-Path -Parent $PSScriptRoot) "outputs\quantagent-bailian.dpapi"
$headers = @{Origin = $root; "X-Quant-Session" = [Guid]::NewGuid().ToString("N")}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'

function Invoke-QuantAgentRequest([string]$Route, $Payload) {
    $json = $Payload | ConvertTo-Json -Depth 7 -Compress
    return Invoke-RestMethod -Uri "$root/api/$Route" -Headers $headers -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType 'application/json' -Method Post -MaximumRedirection 0 -TimeoutSec 40 -UseBasicParsing
}

try {
    if ($ChangeKey -or !(Test-Path -LiteralPath $vault)) {
        $secret = Read-Host 'Enter a Beijing Bailian key (hidden)' -AsSecureString
        if ($secret.Length -lt 24) { throw "Invalid input" }
        $ChangeKey = $true
    } else {
        $secret = Get-Content -LiteralPath $vault | ConvertTo-SecureString
    }
    Write-Host "Connecting to QuantAgent ... "
    $ready = $false
    $deadline = [DateTime]::UtcNow.AddMinutes(2)
    do {
        try {
            $health = Invoke-RestMethod -Uri "$root/api/health" -TimeoutSec 12 -MaximumRedirection 0 -UseBasicParsing
            $ready = $health.ok -and $health.app -eq "QuantAgent"
        } catch { $ready = $false }
        if (!$ready) { Start-Sleep -Seconds 3 }
    } while (!$ready -and [DateTime]::UtcNow -lt $deadline)
    if (!$ready) { throw "Gateway unavailable" }
    $cred = [pscredential]::new("quantagent", $secret)
    $grant = Invoke-QuantAgentRequest "presenter" @{key=$cred.GetNetworkCredential().Password}
    if ($grant.ticket -notmatch '^[A-Za-z0-9_-]{43}$') { throw "No valid ticket" }
    $cred = $null
    if ($Check -or $ChangeKey) {
        $active = Invoke-QuantAgentRequest "config" @{ticket=$grant.ticket}
        if (!$active.presenter) { throw "Not paired" }
        try {
            $test = Invoke-QuantAgentRequest "model" @{format='presenter'}
            if (!$test.ok) { throw "Model check failed" }
            if ($ChangeKey) {
                $parent = Split-Path -Parent $vault
                if (!(Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
                $secret | ConvertFrom-SecureString | Set-Content -LiteralPath $vault -Encoding ASCII
                Write-Host "Key verified and saved for this Windows account."
            }
            Write-Host "Qwen Flash verified via CloudBase."
        } finally {
            $null = Invoke-QuantAgentRequest "config" @{disconnect=$true}
        }
    } else {
        Start-Process -FilePath "$root/#presenter=$($grant.ticket)"
    }
} catch {
    Write-Host "QuantAgent could not start. Check the network or use the public page."
    Write-Host ("Step {0}, {1}" -f $_.InvocationInfo.ScriptLineNumber, $_.Exception.GetType().Name)
    if ($_.Exception.Response) { Write-Host ('HTTP ' + [int]$_.Exception.Response.StatusCode) }
    exit 1
} finally {
    if ($secret) { $secret.Dispose() }
}
