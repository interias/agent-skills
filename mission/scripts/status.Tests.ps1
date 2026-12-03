# Pester 3.4 (ships with Windows PowerShell 5.1): Invoke-Pester .\mission\scripts\status.Tests.ps1
# The script runs as a separate pwsh process. gh and curl are stub scripts (-GhCommand, -CurlCommand) that keep the
# labels of the repository and of issue 7 in a state file and log every call; no test reaches a forge.

$script = Join-Path $PSScriptRoot 'status.ps1'

$ghStub = @'
$line = $args -join ' '
Add-Content -Path $env:STATUS_LOG -Value $line -Encoding utf8
$s = Get-Content $env:STATUS_STATE -Raw -Encoding utf8 | ConvertFrom-Json
$repo = [System.Collections.ArrayList]@($s.repo); $issue = [System.Collections.ArrayList]@($s.issue)
function Save { [IO.File]::WriteAllText($env:STATUS_STATE, (ConvertTo-Json -Compress -InputObject @{ repo = @($repo); issue = @($issue); edits = $s.edits }), (New-Object Text.UTF8Encoding $false)) }
if ($line -match '^label list ') { ConvertTo-Json -Compress -InputObject @(@($repo) | ForEach-Object { @{ name = $_ } }); exit 0 }
if ($line -match '^label create (\S+) --color (\S+) --description (.*) --repo ') { [void]$repo.Add($Matches[1]); Add-Content -Path $env:STATUS_LOG -Value "created $($Matches[1]) $($Matches[2]) $($Matches[3])" -Encoding utf8; Save; exit 0 }
if ($line -match '^issue edit 7 ') {
    $s.edits = [int]$s.edits + 1
    $drop = ($env:STATUS_DROP -eq 'all') -or ($env:STATUS_DROP -eq 'first' -and $s.edits -eq 1)
    if (-not $drop) {
        if ($line -match '--remove-label (\S+)') { foreach ($n in $Matches[1] -split ',') { $issue.Remove($n) } }
        if ($line -match '--add-label (\S+)') { foreach ($n in $Matches[1] -split ',') { if (-not $issue.Contains($n)) { [void]$issue.Add($n) } } }
    }
    Save; exit 0
}
if ($line -match '^issue view 7 ') { ConvertTo-Json -Compress -InputObject @{ labels = @(@($issue) | ForEach-Object { @{ name = $_ } }) }; exit 0 }
exit 1
'@

$curlStub = @'
$cfg = @($input) -join "`n"
$url = [regex]::Match($cfg, '(?m)^url = "(.*)"$').Groups[1].Value
$method = [regex]::Match($cfg, '(?m)^request = "(.*)"$').Groups[1].Value
$auth = [regex]::Match($cfg, '(?m)^header = "Authorization: (.*)"$').Groups[1].Value
$body = ([regex]::Match($cfg, '(?m)^data-binary = "(.*)"$').Groups[1].Value) -replace '\\"', '"'
$path = $url -replace '^https?://[^/]+/api/v1/repos/o/r', ''
Add-Content -Path $env:STATUS_LOG -Value "$method $path $body | $auth" -Encoding utf8
$s = Get-Content $env:STATUS_STATE -Raw -Encoding utf8 | ConvertFrom-Json
$repo = [System.Collections.ArrayList]@($s.repo); $issue = [System.Collections.ArrayList]@($s.issue)
function Save { [IO.File]::WriteAllText($env:STATUS_STATE, (ConvertTo-Json -Compress -InputObject @{ repo = @($repo); issue = @($issue) }), (New-Object Text.UTF8Encoding $false)) }
function Reply($json, $status) { if ($json) { $json }; "$status"; exit 0 }
if ($method -eq 'GET' -and $path -match '^/labels\?limit=50&page=(\d+)$') { $from = ([int]$Matches[1] - 1) * 50; Reply (ConvertTo-Json -Compress -InputObject @(for ($i = $from; $i -lt [Math]::Min($repo.Count, $from + 50); $i++) { @{ id = $i + 1; name = $repo[$i] } })) 200 }
if ("$method $path" -eq 'POST /labels') { [void]$repo.Add(($body | ConvertFrom-Json).name); Save; Reply '' 201 }
if ("$method $path" -eq 'GET /issues/7/labels') { Reply (ConvertTo-Json -Compress -InputObject @(@($issue) | ForEach-Object { @{ id = $repo.IndexOf($_) + 1; name = $_ } })) 200 }
if ("$method $path" -eq 'POST /issues/7/labels') { foreach ($id in ($body | ConvertFrom-Json).labels) { if (-not $issue.Contains($repo[$id - 1])) { [void]$issue.Add($repo[$id - 1]) } }; Save; Reply '[]' 200 }
if ($method -eq 'DELETE' -and $path -match '^/issues/7/labels/(\d+)$') { $n = $repo[[int]$Matches[1] - 1]; if ($issue.Contains($n)) { $issue.Remove($n); Save; Reply '' 204 } else { Reply '' 404 } }
Reply '' 404
'@

$all = @('status/in-arbeit', 'status/blockiert', 'status/haengt')

function Invoke-Status([string[]]$repoLabels, [string[]]$issueLabels, [string[]]$params, [switch]$Gitea, [string]$Drop = '', [string]$Shell = 'pwsh') {
    $dir = Join-Path $TestDrive ([guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $dir | Out-Null
    $stubFile = Join-Path $dir 'stub.ps1'
    Set-Content -Path $stubFile -Value $(if ($Gitea) { $curlStub } else { $ghStub }) -Encoding UTF8
    $state = Join-Path $dir 'state.json'
    [IO.File]::WriteAllText($state, (ConvertTo-Json -Compress -InputObject @{ repo = @($repoLabels); issue = @($issueLabels); edits = 0 }), (New-Object Text.UTF8Encoding $false))
    $log = Join-Path $dir 'calls.log'
    $env:STATUS_STATE = $state; $env:STATUS_LOG = $log; $env:STATUS_DROP = $Drop; $env:FLOTTE_FORGE_KOPF = 'token geheim'
    try {
        $extra = if ($Gitea) { @('-Api', 'http://gitea.invalid/api/v1/repos/o/r', '-CurlCommand', $stubFile, '-GhCommand', 'kein-gh') } else { @('-GhCommand', $stubFile) }
        $out = & $Shell -NoProfile -ExecutionPolicy Bypass -File $script -Repo o/r @params @extra 2>$null
    }
    finally { Remove-Item Env:FLOTTE_FORGE_KOPF; $env:STATUS_DROP = '' }
    $exit = $LASTEXITCODE
    $calls = if (Test-Path $log) { @(Get-Content $log -Encoding UTF8) } else { @() }
    $json = @($out | Where-Object { $_ -match '^\{' })[-1]
    @{ Exit = $exit; Result = $(if ($json) { $json | ConvertFrom-Json } else { $null }); Calls = $calls; State = (Get-Content $state -Raw | ConvertFrom-Json) }
}

Describe 'status.ps1 on GitHub' {
    It 'sets the label and takes the two others off' {
        $r = Invoke-Status $all @('bug', 'status/haengt') @('-Issue', '7', '-Action', 'Set', '-Label', 'in-arbeit')
        $r.Exit | Should Be 0
        $r.Result.ok | Should Be $true
        (@($r.Result.labels) | Sort-Object) -join ',' | Should Be 'bug,status/in-arbeit'
    }

    It 'creates the labels the repository lacks, with colour and description' {
        $r = Invoke-Status @('bug') @() @('-Issue', '7', '-Action', 'Set', '-Label', 'blockiert')
        $r.Exit | Should Be 0
        @($r.Calls | Where-Object { $_ -match '^created ' }).Count | Should Be 3
        @($r.Calls | Where-Object { $_ -match '^created status/haengt fcee0a Zustand f.r KIBO: ein Lauf hat das Ticket aufgegeben' }).Count | Should Be 1
        @($r.State.issue) -contains 'status/blockiert' | Should Be $true
    }

    It 'sets once more when the read-back misses, and succeeds' {
        $r = Invoke-Status $all @() @('-Issue', '7', '-Action', 'Set', '-Label', 'in-arbeit') -Drop first
        $r.Exit | Should Be 0
        $r.Result.ok | Should Be $true
        @($r.Calls | Where-Object { $_ -match '^issue edit 7 ' }).Count | Should Be 2
    }

    It 'exits 1 when the label is missing after the second try' {
        $r = Invoke-Status $all @() @('-Issue', '7', '-Action', 'Set', '-Label', 'in-arbeit') -Drop all
        $r.Exit | Should Be 1
        $r.Result.ok | Should Be $false
    }

    It 'Clear removes only the named label' {
        $r = Invoke-Status $all @('status/in-arbeit', 'status/blockiert') @('-Issue', '7', '-Action', 'Clear', '-Label', 'in-arbeit')
        $r.Exit | Should Be 0
        @($r.Result.labels) -join ',' | Should Be 'status/blockiert'
    }

    It 'Ensure creates the three labels and the mission label, touches no issue' {
        $r = Invoke-Status @('status/haengt') @() @('-Action', 'Ensure', '-EpicLabel', 'epic')
        $r.Exit | Should Be 0
        @($r.Calls | Where-Object { $_ -match '^created ' }).Count | Should Be 3
        @($r.Calls | Where-Object { $_ -match '^created epic ff2bd6 ' }).Count | Should Be 1
        @($r.Calls | Where-Object { $_ -match '^issue ' }).Count | Should Be 0
    }

    It 'creates the labels with the colours and descriptions of the table in forge.md' {
        $forge = Get-Content (Join-Path $PSScriptRoot '..\references\forge.md') -Encoding UTF8
        $rows = @($forge | Where-Object { $_ -match '^\| `status/' })
        $rows.Count | Should Be 3
        $r = Invoke-Status @('bug') @() @('-Issue', '7', '-Action', 'Set', '-Label', 'haengt')
        foreach ($row in $rows) {
            $c = @($row -split '\|' | ForEach-Object { $_.Trim() })
            $name = $c[1].Trim('`'); $color = $c[2].Trim('`').TrimStart('#'); $description = $c[3]
            @($r.Calls | Where-Object { $_ -eq "created $name $color $description" }).Count | Should Be 1
        }
    }

    It 'also runs under Windows PowerShell 5.1, the shell of the orchestrator' {
        $r = Invoke-Status $all @('bug', 'status/haengt') @('-Issue', '7', '-Action', 'Set', '-Label', 'in-arbeit') -Shell powershell
        $r.Exit | Should Be 0
        (@($r.Result.labels) | Sort-Object) -join ',' | Should Be 'bug,status/in-arbeit'
        @($r.Calls | Where-Object { $_ -match '^created ' }).Count | Should Be 0
    }

    It 'refuses Set without issue or label' {
        (Invoke-Status $all @() @('-Action', 'Set', '-Label', 'haengt')).Exit | Should Be 1
        (Invoke-Status $all @() @('-Issue', '7', '-Action', 'Set')).Exit | Should Be 1
    }
}

Describe 'status.ps1 on Gitea' {
    It 'sets by label id, removes the others by id and keeps the token out of the arguments' {
        $r = Invoke-Status $all @('status/haengt') @('-Issue', '7', '-Action', 'Set', '-Label', 'in-arbeit') -Gitea
        $r.Exit | Should Be 0
        @($r.Result.labels) -join ',' | Should Be 'status/in-arbeit'
        @($r.Calls | Where-Object { $_ -match '^DELETE /issues/7/labels/3 ' }).Count | Should Be 1
        @($r.Calls | Where-Object { $_ -match '^POST /issues/7/labels \{"labels":\[1\]\} \| token geheim$' }).Count | Should Be 1
    }

    It 'reads the labels page by page: status labels on page 2 are found, not created again' {
        $many = @(1..52 | ForEach-Object { "etikett-$_" }) + $all
        $r = Invoke-Status $many @() @('-Issue', '7', '-Action', 'Set', '-Label', 'haengt') -Gitea
        $r.Exit | Should Be 0
        @($r.Calls | Where-Object { $_ -match '^POST /labels ' }).Count | Should Be 0
        @($r.Calls | Where-Object { $_ -match '^GET /labels\?limit=50&page=2 ' }).Count | Should Be 1
        @($r.Result.labels) -join ',' | Should Be 'status/haengt'
    }

    It 'creates a missing label by POST and treats a 404 on removal as fine' {
        $r = Invoke-Status @('status/in-arbeit', 'status/blockiert') @() @('-Issue', '7', '-Action', 'Set', '-Label', 'haengt') -Gitea
        $r.Exit | Should Be 0
        @($r.Calls | Where-Object { $_ -match '^POST /labels ' }).Count | Should Be 1
        @($r.Result.labels) -join ',' | Should Be 'status/haengt'
    }
}
