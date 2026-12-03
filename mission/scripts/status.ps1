# Sets the status label of a ticket from its state and reads it back (mission/references/forge.md, "Statuslabels").
# Three labels, at most one per ticket: status/in-arbeit, status/blockiert, status/haengt. They steer nothing.
#   -Action Set    adds -Label and removes the two others, creates what the repository lacks (colour and
#                  description from forge.md), reads the labels back and sets once more when the read-back
#                  misses; a second miss is exit 1.
#   -Action Clear  removes -Label only (end of a run, abort), same read-back.
#   -Action Ensure creates the three labels (and -EpicLabel, magenta) where they are missing; no issue needed.
# Usage: status.ps1 -Repo <owner/name> -Issue 12 -Action Set -Label in-arbeit|blockiert|haengt
#        status.ps1 -Repo <owner/name> -Action Ensure [-EpicLabel epic]
#        [-Api <host>/api/v1/repos/<owner>/<repo>]
# Prints one JSON line {issue, labels, ok} (the labels of the issue after the call). Without -Api the forge is
# GitHub (gh); with -Api it is Gitea through curl, the Authorization header from FLOTTE_FORGE_KOPF, else
# `token $GITEA_TOKEN` (as merge.ps1). -GhCommand and -CurlCommand exist for the tests (status.Tests.ps1).
param(
    [Parameter(Mandatory)][string]$Repo,
    [int]$Issue = 0,
    [Parameter(Mandatory)][ValidateSet('Set', 'Clear', 'Ensure')][string]$Action,
    [ValidateSet('in-arbeit', 'blockiert', 'haengt')][string]$Label = '',
    [string]$EpicLabel = '',
    [string]$Api = '',
    [string]$GhCommand = 'gh',
    [string]$CurlCommand = 'curl'
)

$ErrorActionPreference = 'Stop'
if ($Action -ne 'Ensure' -and (-not $Issue -or -not $Label)) { [Console]::Error.WriteLine('status.ps1: -Issue and -Label are required for Set and Clear'); exit 1 }

# Names, colours and descriptions are the same in every repository (forge.md), so the board looks the same everywhere.
$ui = 'Zustand f' + [char]0xFC + 'r KIBO: '
$defs = [ordered]@{
    'status/in-arbeit' = @{ color = '00f0ff'; description = $ui + 'ein Lauf hat das Ticket angefasst und ist noch nicht fertig. Steuert nichts.' }
    'status/blockiert' = @{ color = 'ff3b5c'; description = $ui + 'das Ticket wartet auf ein anderes Ticket. Steuert nichts.' }
    'status/haengt'    = @{ color = 'fcee0a'; description = $ui + 'ein Lauf hat das Ticket aufgegeben, ohne einen Menschen geht es nicht weiter. Steuert nichts.' }
}
if ($EpicLabel) { $defs[$EpicLabel] = @{ color = 'ff2bd6'; description = 'Mission: wartet auf ihre Missionsziele (gesetzt von /mission, gelesen von KIBO)' } }

$gitea = [bool]$Api
if (-not $gitea) { $ghExe = if ($GhCommand -eq 'gh') { (Get-Command gh -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source } else { $GhCommand } }
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Text.UTF8Encoding]::new($false)

# One call of the Gitea API; the request goes to curl as a config on stdin, so the token never shows in a process
# list. Returns @{ Status; Json }; Status 0 when the server was not reached.
function Invoke-Gitea([string]$method, [string]$path, $body = $null) {
    $kopf = if ($env:FLOTTE_FORGE_KOPF) { $env:FLOTTE_FORGE_KOPF } else { "token $env:GITEA_TOKEN" }
    $q = { param($v) '"' + ($v -replace '\\', '\\' -replace '"', '\"' -replace "`r", '\r' -replace "`n", '\n' -replace "`t", '\t') + '"' }
    $lines = @("url = $(& $q ($Api.TrimEnd('/') + $path))", "request = $(& $q $method)", "header = $(& $q "Authorization: $kopf")", "header = $(& $q 'Accept: application/json')")
    if ($null -ne $body) { $lines += "header = $(& $q 'Content-Type: application/json')", "data-binary = $(& $q (ConvertTo-Json -Compress -Depth 5 -InputObject $body))" }
    $out = @(($lines -join "`n") | & $CurlCommand -sS --config - -w '\n%{http_code}' 2>$null)
    $status = 0
    if (-not $LASTEXITCODE -and $out.Count -and [int]::TryParse("$($out[-1])".Trim(), [ref]$status)) {
        $text = (@($out | Select-Object -SkipLast 1) -join "`n").Trim()
        $json = if ($text) { try { $text | ConvertFrom-Json } catch { $null } } else { $null }
        return @{ Status = $status; Json = $json }
    }
    @{ Status = 0; Json = $null }
}
function Test-Ok($r) { $r.Status -ge 200 -and $r.Status -le 299 }

# Name -> id (Gitea) or name -> $true (GitHub) of the labels the repository has.
function Get-RepoLabels {
    $map = @{}
    if ($gitea) {
        # Gitea caps a list at 50 entries: read pages until one has fewer.
        for ($page = 1; ; $page++) {
            $r = Invoke-Gitea GET "/labels?limit=50&page=$page"
            if (-not (Test-Ok $r)) { throw "labels not readable (HTTP $($r.Status))" }
            $rows = @(@($r.Json) | ForEach-Object { $_ })
            foreach ($l in $rows) { $map[$l.name] = $l.id }
            if ($rows.Count -lt 50) { break }
        }
    }
    else {
        $out = & $ghExe label list --repo $Repo --json name --limit 200
        if ($LASTEXITCODE) { throw 'gh label list failed' }
        # PowerShell 5.1 emits a JSON array as one object; ForEach-Object unrolls it.
        foreach ($l in @($out | ConvertFrom-Json | ForEach-Object { $_ })) { $map[$l.name] = $true }
    }
    $map
}

function New-RepoLabel([string]$name) {
    $d = $defs[$name]
    if ($gitea) {
        $r = Invoke-Gitea POST '/labels' @{ name = $name; color = "#$($d.color)"; description = $d.description }
        if (-not (Test-Ok $r)) { throw "label $name not created (HTTP $($r.Status))" }
    }
    else {
        & $ghExe label create $name --color $d.color --description $d.description --repo $Repo | Out-Null
        if ($LASTEXITCODE) { throw "label $name not created" }
    }
}

function Confirm-RepoLabels {
    $have = Get-RepoLabels
    $made = $false
    foreach ($n in $defs.Keys) { if (-not $have.ContainsKey($n)) { New-RepoLabel $n; $made = $true } }
    if ($made) { $have = Get-RepoLabels }
    $have
}

function Get-IssueLabels {
    if ($gitea) {
        $r = Invoke-Gitea GET "/issues/$Issue/labels"
        if (-not (Test-Ok $r)) { throw "labels of #$Issue not readable (HTTP $($r.Status))" }
        return @(@($r.Json) | ForEach-Object { $_.name })
    }
    $out = & $ghExe issue view $Issue --repo $Repo --json labels
    if ($LASTEXITCODE) { throw "labels of #$Issue not readable" }
    @(($out | ConvertFrom-Json).labels | ForEach-Object { $_.name })
}

function Edit-IssueLabels([string[]]$add, [string[]]$remove, $ids) {
    if ($gitea) {
        foreach ($n in $remove) {
            $r = Invoke-Gitea DELETE "/issues/$Issue/labels/$($ids[$n])"   # 204, or 404 when it was not set: both fine
            if ($r.Status -ne 404 -and -not (Test-Ok $r)) { throw "label $n not removed (HTTP $($r.Status))" }
        }
        if ($add) {
            $r = Invoke-Gitea POST "/issues/$Issue/labels" @{ labels = @($add | ForEach-Object { $ids[$_] }) }
            if (-not (Test-Ok $r)) { throw "label $($add -join ',') not set (HTTP $($r.Status))" }
        }
        return
    }
    $argv = @('issue', 'edit', "$Issue", '--repo', $Repo)
    if ($add) { $argv += '--add-label', ($add -join ',') }
    if ($remove) { $argv += '--remove-label', ($remove -join ',') }
    & $ghExe @argv | Out-Null
    if ($LASTEXITCODE) { throw "gh issue edit #$Issue failed" }
}

try {
    $ids = Confirm-RepoLabels
    if ($Action -eq 'Ensure') { [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @{ issue = 0; labels = @($defs.Keys); ok = $true })); exit 0 }

    $name = "status/$Label"
    $others = @($defs.Keys | Where-Object { $_ -like 'status/*' -and $_ -ne $name })
    $ok = $false
    for ($try = 0; $try -lt 2 -and -not $ok; $try++) {
        if ($Action -eq 'Set') { Edit-IssueLabels @($name) $others $ids } else { Edit-IssueLabels @() @($name) $ids }
        $now = Get-IssueLabels
        $ok = if ($Action -eq 'Set') { ($now -contains $name) -and -not ($others | Where-Object { $now -contains $_ }) } else { $now -notcontains $name }
    }
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @{ issue = $Issue; labels = @($now); ok = $ok }))
    if (-not $ok) { [Console]::Error.WriteLine("status.ps1: #$Issue does not carry the expected labels after two tries"); exit 1 }
}
catch {
    [Console]::Error.WriteLine("status.ps1: $($_.Exception.Message)")
    exit 1
}
