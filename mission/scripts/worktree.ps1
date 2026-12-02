<#
.SYNOPSIS
    Creates and removes /mission worktrees: env files copied, dependency folders linked, every
    step checked.

.DESCRIPTION
    Up: reads the YAML frontmatter of .claude/epic.md in -RepoRoot (worktree_root, link_dirs,
    always_link, env_files, test_isolation_env, port_env; unknown keys are ignored, missing keys
    take the defaults of mission/references/adapter.md) and creates a git worktree at
    <worktree_root>/<Package> on -Branch (reused when it exists, otherwise created from -From).
    It copies env_files from the main checkout and links every link_dirs and always_link folder
    to its counterpart in the main checkout (Windows: directory junction, elsewhere: symlink);
    all of them go into every worktree, whatever the package touches. Each link is verified to be
    a link to the expected target - a copied folder is an error, not a success. The links are
    recorded in a manifest in the worktree's git dir, which `git status` does not see and
    `git worktree remove` deletes. In every copied env file it sets test_isolation_env to the
    package number, port_env to a free port (when the adapter names one) and COMPOSE_PROJECT_NAME
    to <repo>-<Package>. It writes a lock file to <git common dir>/epic-locks/<Package>.json,
    outside every worktree, so `git status` stays clean and a later cleanup finds all locks of the
    repo in one folder. stdout carries exactly one JSON object (path, branch, port, isolation,
    project, envFiles, lock, sessionPid, warnings); every message goes to stderr. Without an
    adapter or without frontmatter, Up stops with exit 1 and names what is missing.

    Down: stops what clearly belongs to <worktree_root>/<Package>, then removes the worktree and
    deletes the lock. Clearly belongs means: compose projects whose
    com.docker.compose.project.working_dir lies in the worktree, or named <repo>-<Package> when
    they have no working_dir or one container's working_dir lies under worktree_root (a name match
    with every working_dir outside worktree_root is left alone and reported: a parallel project
    may share the name; `docker compose -p <name> down`, for a project of another name with
    `--rmi local`. The images and volumes of <repo>-<Package> stay for 72 hours: Down only notes the
    time in <git common dir>/epic-leftovers/<Package>.json, CleanupStale removes them afterwards
    (below), and Up drops the note; docker from PATH, otherwise docker in a
    running WSL distribution with its /mnt/<drive> working_dir read as a Windows path; WSL is never
    started for this; without either the compose step is skipped and reported, not an error), and
    processes whose command line, executable or working directory lies in the worktree. Paths are
    compared case-insensitively and only at a separator, so ...\35 never matches ...\350. The
    calling process and its ancestors are never stopped. Unless the path is a linked worktree of
    -RepoRoot with a manifest, Down stops nothing and ends with exit 1 - except for its own lock
    whose worktree git no longer knows (#106): then it stops compose and processes of the path, prunes a
    stale entry, deletes the folder only when it is missing or empty and no link (never recursively),
    and removes the lock; a folder with content or a link stays with its lock (exit 1). Down reports every stopped
    project and process on stdout. Then it refuses a dirty worktree (its processes are stopped by
    then; worktree and lock stay), removes the links from the manifest one by one without
    recursion, refuses to go on while any reparse point is left, runs `git worktree remove`
    without --force, and only then deletes what is left of the folder. A recursive delete
    through a junction destroys the main checkout's node_modules (KOKOS, 2026-09-18). Do not call
    Down from a shell whose working directory lies in the worktree: `git worktree remove` fails
    there.

    CleanupStale (#36): clears what a dead session left behind, run at the start of every /mission and
    /mission-aufraeumen. It never merges, never starts an agent and never deletes a dirty worktree.
    - A lock in <git common dir>/epic-locks whose session is dead goes the way of Down (run as a
      child process). Dead means: the PID does not run, or it runs with a start time other than
      sessionStarted (the PID was reused) - and the session of the lock does not run under another
      PID either: a restarted Claude session keeps its session id, which Up records with the folder
      of Claude's session files, and a living process with that id keeps the lock. A dirty worktree stays, as do its lock and branch; it is
      reported with path, branch and reason (its processes are already stopped, as in Down). A lock
      whose worktree folder is gone or no longer registered: compose and processes of that path are
      stopped, a registered entry without folder is pruned (`git worktree prune`), the lock goes.
    - A lock whose session lives is left alone. So is a lock whose holder file exists: Up records
      EPIC_LOCK_HOLDER as holder; the fleet driver sets it for its runs (claude -p has no process
      between two turns) and deletes the file when the epic ends.
    - Narrowed reading of #36 AC 2: a worktree registered in `git worktree list` without a lock (one
      that Up did not create, or whose lock is gone) is not touched - no process stopped, no
      compose project, nothing removed - and is reported as skipped with "no lock (not created by
      Up)". Read literally, AC 2 would stop the test processes of every parallel run.
    - Orphans are stopped: processes whose command line, executable or working directory lies in
      <worktree_root>/<name>, and compose projects whose working_dir lies there or that are named
      <repo>-<name> with a working_dir that is missing or lies under worktree_root (a sibling repo
      app-2 has the default project name app-2 and stays alone; a container under worktree_root is
      enough for a mixed project; a working_dir that is no path of this host, such as /home/... in
      WSL, counts as outside; /mnt/<drive>/... from docker in WSL is read as <drive>:\...), where <name> looks like a package (494, 490-p2, epic-490), is not the main checkout,
      is no registered worktree, has no lock left and is no repo or worktree of another repo (a
      .git directory, or a .git file naming a gitdir outside this repo). Anything else under
      worktree_root is not attributable to a run and stays untouched; a lock never makes such a
      folder a target either.
    - Notes in epic-leftovers older than 72 hours: the images, and the volumes named
      <repo>-<Package>_*, with the label com.docker.compose.project=<repo>-<Package> are removed
      without force, also when no container is left (`docker compose run --rm` leaves none). They and
      the note stay while a lock, the worktree folder or a container of the project exists, while one
      is in use, or while a folder <repo>-<Package> lies next to the repo (a sibling repo may own the
      name).
    Without docker on PATH or in a running WSL distribution the compose part is skipped and
    reported, not an error.
    stdout carries exactly one JSON array; each entry has kind (lock, process, compose, worktree),
    id, path, branch, action (stopped, removed, skipped) and reason. "Nothing to do" means no entry
    with stopped or removed; the list may still hold skipped entries (living locks, worktrees
    without lock, dirty worktrees), and stderr then says "CleanupStale: nothing to do". A step that
    fails is recorded as skipped with reason "failed: ...", the run goes on, and the exit code is 1;
    otherwise 0, a dirty worktree included.

    The script never installs dependencies, never deletes branches, never merges, never starts
    an agent and never uses --force.
    Any deviation ends with exit code 1 and a message on stderr; nothing is guessed.

.PARAMETER Action
    Up, Down or CleanupStale. All paths and settings come from the adapter and from -Package;
    CleanupStale takes only -RepoRoot (and -AdapterFile). (Add and Remove, the older call form with explicit paths,
    are gone since #38.)

.PARAMETER RepoRoot
    Absolute path of the main checkout. Links point there; env files are copied from there.

.PARAMETER Package
    Up and Down only. Package number, e.g. 494 (or epic-490 for the epic worktree). The worktree
    lies at <worktree_root>/<Package>.

.PARAMETER SessionPid
    Up only. PID written to the lock as the owner of the package. It must outlive the package:
    the shell that runs this script exits right after the call, and a lock with its PID would
    look dead at once. Default: the nearest ancestor process named claude, i.e. the Claude Code
    session that runs the epic. Without such an ancestor, Up stops and asks for -SessionPid.
    With the default owner, or when CLAUDE_PID names the given PID, Up also records the session
    id from CLAUDE_CODE_SESSION_ID: it survives a restart of the session, the PID does not.

.PARAMETER Branch
    Up only. Branch to check out. Reused when it exists; otherwise created from -From.

.PARAMETER From
    Up only. Start point for a new branch, e.g. the current epic head.

.PARAMETER Detach
    Up only. The worktree stands on a detached HEAD at -From instead of on a branch; no branch is
    created (the night run of `flotte nachtlauf` on origin/<base>). Takes -From, no -Branch.

.PARAMETER AdapterFile
    Up, Down and CleanupStale. Absolute path of the adapter file to read instead of
    <RepoRoot>/.claude/epic.md (#38). It exists for the switch-over only: while the adapter's
    frontmatter stands on the epic branch and not yet in the main checkout, /mission passes the
    confirmed version (first from its scratchpad, then <epic worktree>/.claude/epic.md) until the
    pull request is merged. It is not a way around the adapter. The same checks apply: the file
    must exist and carry frontmatter, otherwise exit 1.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File worktree.ps1 -Action Up -RepoRoot C:\src\app -Package 494 -Branch agent/494-slug -From epic/490-slug

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File worktree.ps1 -Action Down -RepoRoot C:\src\app -Package 494

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File worktree.ps1 -Action CleanupStale -RepoRoot C:\src\app
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Up', 'Down', 'CleanupStale')][string]$Action,
    [Parameter(Mandatory)][string]$RepoRoot,
    [string]$Package,
    [int]$SessionPid = 0,
    [string]$Branch,
    [string]$From,
    [switch]$Detach,
    [string]$AdapterFile
)

$ErrorActionPreference = 'Stop'
$onWindows = $PSVersionTable.PSEdition -eq 'Desktop' -or $IsWindows
$manifestName = 'epic-links.json'

function Fail([string]$message) {
    [Console]::Error.WriteLine("worktree.ps1: $message")
    exit 1
}

# `powershell -File` hands an array argument over as one comma-separated string.
function Split-List([string[]]$values) {
    @($values | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}

function Invoke-Git([string[]]$arguments) {
    $output = & git @arguments
    if ($LASTEXITCODE -ne 0) { Fail "git $($arguments -join ' ') failed (exit $LASTEXITCODE)." }
    $output
}

function Get-FullPath([string]$path) {
    [IO.Path]::GetFullPath($path).TrimEnd('\', '/')
}

# The full path with every junction or symlink on the way replaced by its target, the way git
# records a worktree. A worktree_root reached through a link (C:\Users\me\git -> D:\git) otherwise
# never matches `git worktree list`, and Down leaves the worktree standing.
function Resolve-RealPath([string]$path) {
    $full = Get-FullPath $path
    $root = [IO.Path]::GetPathRoot($full)
    $current = $root.TrimEnd('\', '/')
    foreach ($part in @($full.Substring($root.Length) -split '[\\/]' | Where-Object { $_ })) {
        $next = "$current\$part"
        if ((Test-Path -LiteralPath $next) -and (Test-ReparsePoint $next)) {
            $target = @((Get-Item -LiteralPath $next -Force).Target)[0]
            if ($target) {
                $target = $target -replace '^\\\?\?\\', ''
                if (-not [IO.Path]::IsPathRooted($target)) { $target = Join-Path $current $target }
                $next = Resolve-RealPath $target
            }
        }
        $current = $next
    }
    $current
}

function Test-ReparsePoint([string]$path) {
    [bool]((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)
}

function Get-LinkTarget([string]$path) {
    $target = @((Get-Item -LiteralPath $path -Force).Target)[0]
    if (-not $target) { return $null }
    # Junction targets can come back with the \??\ prefix of the raw reparse data.
    Get-FullPath ($target -replace '^\\\?\?\\', '')
}

function Get-ReparsePoints([string]$path) {
    @(Get-ChildItem -LiteralPath $path -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
}

function Get-ManifestPath([string]$worktree) {
    $gitDir = Invoke-Git @('-C', $worktree, 'rev-parse', '--absolute-git-dir')
    Join-Path $gitDir $manifestName
}

function Save-Manifest([string]$path, $links) {
    $json = ConvertTo-Json -InputObject @{ links = @($links) } -Depth 3
    [IO.File]::WriteAllText($path, $json, (New-Object Text.UTF8Encoding $false))
}

function ConvertFrom-YamlScalar([string]$text) {
    $text = $text.Trim()
    if ($text -match '^(["''])(?<inner>.*)\1$') { return $Matches.inner }
    $text = ($text -replace '\s+#.*$', '').Trim()
    if ($text -match '^(["''])(?<inner>.*)\1$') { return $Matches.inner }
    if (-not $text) { return $null }
    if ($text -match '^\[(?<items>.*)\]$') {
        return , @($Matches.items -split ',' | ForEach-Object { $_.Trim().Trim('"', "'") } | Where-Object { $_ })
    }
    $text
}

# Reads the flat YAML frontmatter of the adapter: `key: value`, `key: [a, b]` and `- item` lists.
# Nested maps such as test_commands are skipped; this script does not need them.
function Read-Adapter([string]$repo) {
    $path = Join-Path $repo '.claude\epic.md'
    if ($AdapterFile) {
        if (-not [IO.Path]::IsPathRooted($AdapterFile)) { Fail "-AdapterFile '$AdapterFile' is not an absolute path." }
        if (-not (Test-Path -LiteralPath $AdapterFile -PathType Leaf)) { Fail "No adapter at -AdapterFile $AdapterFile." }
        $path = $AdapterFile
    } elseif (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        $old = Join-Path $repo '.claude\prd.md'
        if (-not (Test-Path -LiteralPath $old -PathType Leaf)) { Fail "No adapter at $path. $Action reads worktree_root, link_dirs, env_files, test_isolation_env and port_env from its YAML frontmatter; nothing is guessed." }
        [Console]::Error.WriteLine("worktree.ps1: reading the adapter under its old name $old; rename it to .claude/epic.md.")
        $path = $old
    }
    $lines = [IO.File]::ReadAllLines($path)
    $end = -1
    if ($lines.Count -gt 0 -and $lines[0].Trim() -eq '---') {
        for ($i = 1; $i -lt $lines.Count; $i++) { if ($lines[$i].Trim() -eq '---') { $end = $i; break } }
    }
    if ($end -lt 0) { Fail "$path has no YAML frontmatter (a block between two --- lines at the top). $Action reads worktree_root, link_dirs, env_files, test_isolation_env and port_env from it; nothing is guessed." }
    $keys = @{}
    $current = $null
    for ($i = 1; $i -lt $end; $i++) {
        $line = $lines[$i]
        if ($line -match '^\s*(#|$)') { continue }
        if ($line -match '^(?<key>[A-Za-z_][A-Za-z0-9_]*)\s*:(?<value>.*)$') {
            $current = $Matches.key
            $keys[$current] = ConvertFrom-YamlScalar $Matches.value
        } elseif ($current -and $line -match '^\s*-\s+(?<item>.+)$') {
            $item = ConvertFrom-YamlScalar $Matches.item
            if ($null -eq $keys[$current]) { $keys[$current] = @($item) } else { $keys[$current] = @($keys[$current]) + $item }
        }
        # Any other indented line belongs to a nested map and is skipped.
    }
    $keys
}

function Get-WorktreeRoot($adapter, [string]$repo) {
    $root = $adapter['worktree_root']
    if (-not $root) { $root = "../$(Split-Path -Leaf $repo)-worktrees" }
    if (-not [IO.Path]::IsPathRooted($root)) { $root = Join-Path $repo $root }
    Resolve-RealPath $root
}

function Get-ComposeProjectName([string]$repo, [string]$package) {
    # Compose accepts lowercase letters, digits, dashes and underscores.
    "$(Split-Path -Leaf $repo)-$package".ToLowerInvariant() -replace '[^a-z0-9_-]', '-'
}

function Get-LockPath([string]$repo, [string]$package) {
    $common = Invoke-Git @('-C', $repo, 'rev-parse', '--git-common-dir')
    if (-not [IO.Path]::IsPathRooted($common)) { $common = Join-Path $repo $common }
    Join-Path (Get-FullPath $common) "epic-locks\$package.json"
}

function Get-ParentPid([int]$id) {
    if ($onWindows) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
        if ($p) { return [int]$p.ParentProcessId }
        return 0
    }
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($p -and $p.Parent) { return [int]$p.Parent.Id }
    0
}

# The calling process and all its ancestors, so Down never stops the shell or session that runs it.
function Get-AncestorPids {
    $ids = @($PID)
    $id = $PID
    for ($i = 0; $i -lt 64; $i++) {
        $parent = Get-ParentPid $id
        if ($parent -le 0 -or $ids -contains $parent) { break }
        $ids += $parent
        $id = $parent
    }
    $ids
}

function Find-SessionPid {
    foreach ($id in @(Get-AncestorPids | Select-Object -Skip 1)) {
        $p = Get-Process -Id $id -ErrorAction SilentlyContinue
        if ($p -and $p.ProcessName -eq 'claude') { return [int]$id }
    }
    0
}

function Get-FreePort {
    # Port 0 lets the OS hand out a port that is free right now.
    $listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    try { $listener.LocalEndpoint.Port } finally { $listener.Stop() }
}

$sep = [IO.Path]::DirectorySeparatorChar

function Test-UnderPath([string]$candidate, [string]$root) {
    if (-not $candidate) { return $false }
    if ($onWindows) { $candidate = $candidate -replace '/', '\' }
    $candidate = $candidate.TrimEnd($sep)
    $candidate.Equals($root, [StringComparison]::OrdinalIgnoreCase) -or
        $candidate.StartsWith("$root$sep", [StringComparison]::OrdinalIgnoreCase)
}

function Test-CommandLineUnderPath([string]$commandLine, [string]$root) {
    if (-not $commandLine) { return $false }
    if ($onWindows) { $commandLine = $commandLine -replace '/', '\' }
    # The path must end at a separator, a quote, whitespace or the end: ...\35 never matches ...\350.
    $commandLine -match ('(?i)' + [regex]::Escape($root) + '(?=[\\/"''\s]|$)')
}

function Get-ProcessCwd([int]$id) {
    if (-not $onWindows) {
        try { return (Get-Item -LiteralPath "/proc/$id/cwd" -Force -ErrorAction Stop).Target } catch { return $null }
    }
    if (-not ('EpicProcessCwd' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class EpicProcessCwd {
    [StructLayout(LayoutKind.Sequential)]
    struct BasicInfo { public IntPtr ExitStatus; public IntPtr PebBaseAddress; public IntPtr Affinity; public IntPtr BasePriority; public IntPtr UniqueProcessId; public IntPtr ParentProcessId; }
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr handle, out bool wow64);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr handle, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr handle, int infoClass, ref BasicInfo info, int size, out int returned);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr handle, int infoClass, out IntPtr info, int size, out int returned);

    static byte[] Read(IntPtr handle, long address, int size) {
        byte[] buffer = new byte[size];
        IntPtr read;
        if (!ReadProcessMemory(handle, new IntPtr(address), buffer, new IntPtr(size), out read) || read.ToInt64() != size) return null;
        return buffer;
    }

    // Current directory from the process parameters in the PEB; null when it cannot be read.
    public static string Get(int pid) {
        if (IntPtr.Size != 8) return null;
        IntPtr handle = OpenProcess(0x0410, false, pid);
        if (handle == IntPtr.Zero) return null;
        try {
            bool wow64;
            int returned, length;
            long buffer;
            if (IsWow64Process(handle, out wow64) && wow64) {
                IntPtr peb32;
                if (NtQueryInformationProcess(handle, 26, out peb32, IntPtr.Size, out returned) != 0 || peb32 == IntPtr.Zero) return null;
                byte[] parameters = Read(handle, peb32.ToInt64() + 0x10, 4);
                if (parameters == null) return null;
                byte[] text = Read(handle, BitConverter.ToUInt32(parameters, 0) + 0x24, 8);
                if (text == null) return null;
                length = BitConverter.ToUInt16(text, 0);
                buffer = BitConverter.ToUInt32(text, 4);
            } else {
                BasicInfo info = new BasicInfo();
                if (NtQueryInformationProcess(handle, 0, ref info, Marshal.SizeOf(info), out returned) != 0) return null;
                byte[] parameters = Read(handle, info.PebBaseAddress.ToInt64() + 0x20, 8);
                if (parameters == null) return null;
                byte[] text = Read(handle, BitConverter.ToInt64(parameters, 0) + 0x38, 16);
                if (text == null) return null;
                length = BitConverter.ToUInt16(text, 0);
                buffer = BitConverter.ToInt64(text, 8);
            }
            if (length == 0 || length > 65534) return null;
            byte[] chars = Read(handle, buffer, length);
            return chars == null ? null : System.Text.Encoding.Unicode.GetString(chars);
        } finally { CloseHandle(handle); }
    }
}
'@
    }
    [EpicProcessCwd]::Get($id)
}

function Get-WorktreeProcesses([string]$root) {
    $skip = Get-AncestorPids
    $all = if ($onWindows) {
        Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ Id = [int]$_.ProcessId; Name = $_.Name; CommandLine = $_.CommandLine; Path = $_.ExecutablePath } }
    } else {
        Get-Process | ForEach-Object { [pscustomobject]@{ Id = $_.Id; Name = $_.ProcessName; CommandLine = $_.CommandLine; Path = $_.Path } }
    }
    foreach ($p in $all) {
        if ($p.Id -le 4 -or $skip -contains $p.Id) { continue }
        if ((Test-CommandLineUnderPath $p.CommandLine $root) -or (Test-UnderPath $p.Path $root) -or (Test-UnderPath (Get-ProcessCwd $p.Id) $root)) { $p }
    }
}

# The docker command: docker from PATH, otherwise docker inside a running WSL distribution
# (`wsl -d <distro> -e docker`, #34 follow-up). WSL is never started for this: without a running
# distribution no container runs either. $null when neither answers `docker ps`.
function Get-DockerCommand {
    $docker = @(Get-Command docker -CommandType Application -ErrorAction SilentlyContinue)[0]
    if ($docker) { return @{ Exe = $docker.Source; Prefix = @(); Wsl = $false } }
    if (-not $onWindows) { return $null }
    $wsl = @(Get-Command wsl -CommandType Application -ErrorAction SilentlyContinue)[0]
    if (-not $wsl) { return $null }
    # wsl.exe writes UTF-16; read in the console code page, every other byte is a NUL. A distribution
    # name has no spaces, so a "no running distributions" message never counts as one.
    $running = @(& $wsl.Source --list --running --quiet | ForEach-Object { "$_".Replace("`0", '').Trim() } | Where-Object { $_ -match '^[\w.-]+$' })
    if ($LASTEXITCODE -ne 0) { return $null }
    foreach ($distro in $running) {
        $candidate = @{ Exe = $wsl.Source; Prefix = @('-d', $distro, '-e', 'docker'); Wsl = $true }
        & $candidate.Exe @($candidate.Prefix + @('ps', '-q')) | Out-Null
        if ($LASTEXITCODE -eq 0) { return $candidate }
    }
    $null
}

# /mnt/c/x/y -> C:\x\y. Any other path stays as it is and is then no path of this host.
function ConvertFrom-WslPath([string]$path) {
    if ($path -match '^/mnt/(?<drive>[a-zA-Z])(?<rest>/.*)?$') {
        $rest = if ($Matches.rest) { $Matches.rest -replace '/', '\' } else { '\' }
        return "$($Matches.drive.ToUpperInvariant()):$rest"
    }
    $path
}

# Compose containers as Name and WorkingDir. Reachable is false, and reported, without docker.
function Get-ComposeProjects {
    $script:docker = Get-DockerCommand
    if (-not $docker) {
        $reason = 'docker not reachable (not on PATH, no running WSL distribution with docker)'
        Write-Host "Compose skipped: $reason."
        return @{ Reachable = $false; Reason = $reason; Projects = @() }
    }
    $ids = @(& $docker.Exe @($docker.Prefix + @('ps', '-a', '-q', '--filter', 'label=com.docker.compose.project')))
    if ($LASTEXITCODE -ne 0) {
        $reason = "docker not reachable (docker ps exit $LASTEXITCODE)"
        Write-Host "Compose skipped: $reason."
        return @{ Reachable = $false; Reason = $reason; Projects = @() }
    }
    $ids = @($ids | Where-Object { $_ })
    $projects = @()
    if ($ids) {
        $inspect = (& $docker.Exe @($docker.Prefix + @('inspect') + $ids)) | Out-String
        if ($LASTEXITCODE -ne 0) { Fail "docker inspect failed (exit $LASTEXITCODE). Nothing removed." }
        # PowerShell 5.1 emits a JSON array as one object; ForEach-Object unrolls it.
        foreach ($container in @($inspect | ConvertFrom-Json | ForEach-Object { $_ })) {
            $labels = $container.Config.Labels
            $name = $labels.'com.docker.compose.project'
            $dir = $labels.'com.docker.compose.project.working_dir'
            # Docker in WSL labels /mnt/c/...; the path protections compare Windows paths.
            if ($docker.Wsl -and $dir) { $dir = ConvertFrom-WslPath $dir }
            if ($name) { $projects += [pscustomobject]@{ Name = $name; WorkingDir = $dir } }
        }
    }
    @{ Reachable = $true; Projects = $projects }
}

# --rmi local also removes the images the project built itself (pulled ones stay), otherwise they stay
# for good (KOKOS package 275: 4.4 GB, found 2026-11-12). The package project itself comes without it:
# its images have the grace period of Set-ComposeLeftovers.
function Stop-ComposeProject([string]$name, [bool]$keepImages) {
    $down = @('compose', '-p', $name, 'down')
    if (-not $keepImages) { $down += @('--rmi', 'local') }
    & $docker.Exe @($docker.Prefix + $down) | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail "docker $($down -join ' ') failed (exit $LASTEXITCODE). Nothing removed." }
    Write-Host "Stopped compose project $name."
}

# A project name that matches by name counts only if it has no working_dir or one container lies under
# worktree_root: a sibling repo app-2 has the default project name app-2, so the name alone is not enough.
# A path .NET cannot parse counts as outside, so one odd label does not abort the compose step.
function Test-ComposeNameMatchCounts($dirs, [string]$worktreeRoot) {
    $dirs = @($dirs | Where-Object { $_ })
    [bool](-not $dirs -or @($dirs | Where-Object { try { Test-UnderPath (Get-FullPath $_) $worktreeRoot } catch { $false } }))
}

function Stop-WorktreeCompose([string]$root, [string]$package, [string]$worktreeRoot) {
    $project = Get-ComposeProjectName $RepoRoot $package
    $compose = Get-ComposeProjects
    if (-not $compose.Reachable) { return }
    $names = @()
    $leftAlone = $false
    foreach ($group in @($compose.Projects | Group-Object Name)) {
        $dirs = @($group.Group | ForEach-Object { $_.WorkingDir } | Where-Object { $_ })
        if (@($group.Group | Where-Object { Test-UnderPath $_.WorkingDir $root })) { $names += $group.Name }
        elseif ($group.Name -eq $project) {
            if (Test-ComposeNameMatchCounts $dirs $worktreeRoot) { $names += $group.Name }
            else { $leftAlone = $true; Write-Host "Compose: $($group.Name) matches the package name, but working_dir $($dirs -join ', ') lies outside worktree_root; left alone." }
        }
    }
    if (-not $names) { Write-Host 'Compose: no project belongs to this worktree.' }
    foreach ($name in $names) { Stop-ComposeProject $name ($name -eq $project) }
    if (-not $leftAlone) { Set-ComposeLeftovers $package }
}

# How long the images and volumes of a package stay after Down, counted from Down: the creation date of
# an image built from cache says nothing about its last use.
$leftoverHours = 72

function Get-LeftoverPath([string]$package) {
    Join-Path (Split-Path -Parent (Split-Path -Parent (Get-LockPath $RepoRoot $package))) "epic-leftovers\$package.json"
}

function Set-ComposeLeftovers([string]$package) {
    $path = Get-LeftoverPath $package
    New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
    [IO.File]::WriteAllText($path, (ConvertTo-Json @{ since = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }))
}

# Images and volumes of the package project outlive its containers: `docker compose run --rm` leaves
# no container, and `down` without one finds nothing to remove (agent-skills, found 2026-11-30: 54 GB
# of package images, 25 GB of package volumes). The label com.docker.compose.project marks what the
# project built or created; pulled images carry none. No --force: what is still in use stays. $true
# when nothing is left to remove.
function Remove-ComposeLeftovers([string]$project, [string]$worktreeRoot) {
    $sibling = Join-Path (Split-Path -Parent $RepoRoot) $project
    if ((Test-Path -LiteralPath $sibling) -and -not (Test-UnderPath $sibling $worktreeRoot)) {
        Write-Host "Compose: $sibling exists next to the repo; images and volumes of $project left alone."
        return $false
    }
    $filter = @('--filter', "label=com.docker.compose.project=$project")
    $images = @(& $docker.Exe @($docker.Prefix + @('image', 'ls') + $filter + @('--format', '{{.Repository}}:{{.Tag}}')) | Where-Object { $_ -and $_ -notmatch '<none>' })
    if ($LASTEXITCODE -ne 0) { Fail "docker image ls for $project failed (exit $LASTEXITCODE). Nothing removed." }
    $volumes = @(& $docker.Exe @($docker.Prefix + @('volume', 'ls', '-q') + $filter) | Where-Object { $_ -and $_.StartsWith("${project}_") })
    if ($LASTEXITCODE -ne 0) { Fail "docker volume ls for $project failed (exit $LASTEXITCODE). Nothing removed." }
    $all = $true
    foreach ($kind in @(@{ Name = 'image'; Items = $images }, @{ Name = 'volume'; Items = $volumes })) {
        if (-not $kind.Items) { continue }
        & $docker.Exe @($docker.Prefix + @($kind.Name, 'rm') + $kind.Items) | Out-Null
        if ($LASTEXITCODE -ne 0) { $all = $false; Write-Host "Compose: docker $($kind.Name) rm for $project failed (exit $LASTEXITCODE); what is still in use stays." }
        else { Write-Host "Removed $($kind.Name)s of ${project}: $($kind.Items -join ', ')." }
    }
    $all
}

function Stop-FoundProcesses($found) {
    foreach ($p in @($found)) {
        $proc = Get-Process -Id $p.Id -ErrorAction SilentlyContinue
        if (-not $proc) { continue }
        try { $proc.Kill() }
        catch { if (-not $proc.HasExited) { Fail "Could not stop process $($p.Id) ($($p.Name)): $($_.Exception.Message). Nothing removed." } }
        if (-not $proc.WaitForExit(10000)) { Fail "Process $($p.Id) ($($p.Name)) is still running. Nothing removed." }
        Write-Host "Stopped process $($p.Id) ($($p.Name))."
    }
}

if (-not [IO.Path]::IsPathRooted($RepoRoot)) { Fail "'$RepoRoot' is not an absolute path. Relative paths break once the shell's working directory moves." }
$RepoRoot = Get-FullPath $RepoRoot

if ($Action -eq 'CleanupStale') {
    if ($Package) { Fail 'CleanupStale works on the whole repo; do not pass -Package.' }
    $adapter = Read-Adapter $RepoRoot
    $worktreeRoot = Get-WorktreeRoot $adapter $RepoRoot
    $lockDir = Split-Path -Parent (Get-LockPath $RepoRoot 'x')
    $commonDir = Split-Path -Parent $lockDir
    $composePrefix = Get-ComposeProjectName $RepoRoot ''
    # Package folders carry the run ID: 494, 490-p2 (spec package), epic-490 (epic worktree).
    $packagePattern = '^(epic-)?\d+(-p\d+)?$'
    $entries = New-Object Collections.ArrayList
    $failed = $false
    $hostLines = @()

    # From here on a failing step is recorded and the run goes on: stdout carries only the JSON
    # list, so the messages of the shared functions go to stderr and are kept for the entries.
    function Fail([string]$message) { throw $message }
    function Write-Host([string]$Object) {
        [Console]::Error.WriteLine("worktree.ps1: $Object")
        $script:hostLines += $Object
    }

    function Add-Entry([string]$kind, $id, $path, [string]$action, [string]$reason, $branch = $null) {
        [void]$entries.Add([pscustomobject][ordered]@{ kind = $kind; id = $id; path = $path; branch = $branch; action = $action; reason = $reason })
    }

    function Add-Failure([string]$kind, $id, $path, [string]$message) {
        $script:failed = $true
        [Console]::Error.WriteLine("worktree.ps1: $message")
        Add-Entry $kind $id $path 'skipped' "failed: $message"
    }

    # Turns the messages of Down and of the shared stop functions into entries.
    function Add-StopEntries([string[]]$lines, [string]$package, [string]$reason, $branch) {
        foreach ($line in $lines) {
            if ($line -match '^Stopped compose project (?<name>.+)\.$') { Add-Entry 'compose' $Matches.name $null 'stopped' "package ${package}: $reason" }
            elseif ($line -match '^Removed (?<kind>image|volume)s of (?<name>[^:]+): (?<items>.+)\.$') { Add-Entry 'compose' $Matches.name $null 'removed' "$($Matches.kind)s $($Matches.items) of package ${package}: $reason" }
            elseif ($line -match '^Stopped process (?<id>\d+) \((?<name>.*)\)\.$') { Add-Entry 'process' ([int]$Matches.id) $null 'stopped' "$($Matches.name) in package ${package}: $reason" }
            elseif ($line -match '^Worktree removed: (?<path>.+)$') { Add-Entry 'worktree' $package $Matches.path 'removed' $reason $branch }
            elseif ($line -match '^Lock removed: (?<path>.+)$') { Add-Entry 'lock' $package $Matches.path 'removed' $reason }
        }
    }

    function Get-LinkedWorktrees {
        $list = @()
        $current = $null
        foreach ($line in @(Invoke-Git @('-C', $RepoRoot, 'worktree', 'list', '--porcelain'))) {
            if ($line -like 'worktree *') {
                $current = [pscustomobject]@{ Path = (Get-FullPath $line.Substring(9)); Branch = $null }
                $list += $current
            } elseif ($current -and $line -like 'branch *') {
                $current.Branch = $line.Substring(7) -replace '^refs/heads/', ''
            }
        }
        @($list | Select-Object -Skip 1)
    }

    # $null while the session lives; otherwise why it counts as dead.
    function Get-DeadSessionReason($lock) {
        $id = [int]$lock.sessionPid
        if ($id -le 0) { return 'lock names no session PID' }
        $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
        if (-not $proc) { return "session $id is gone" }
        if (-not $lock.sessionStarted) { return $null }
        $expected = $lock.sessionStarted
        if ($expected -isnot [datetime]) {
            $expected = [datetime]::Parse([string]$expected, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind)
        }
        # A start time that cannot be read is taken as the same process: stop nothing on a guess.
        # Reading it throws for some processes and silently yields $null for a protected system
        # process that took over the PID (BRIQNET, 2026-11-12: AggregatorHost on a session's PID).
        try { $actual = $proc.StartTime } catch { return $null }
        if (-not $actual) { return $null }
        if ([Math]::Abs(($actual.ToUniversalTime() - $expected.ToUniversalTime()).TotalSeconds) -lt 1) { return $null }
        "PID $id was reused (started $($actual.ToString('o')), the lock says $($lock.sessionStarted))"
    }

    # The PID under which the session of a lock runs now, 0 when it does not. Claude Code keeps one
    # file per running session in <config dir>/sessions: <pid>.json with pid, sessionId and
    # procStart, the start of the process as a Windows FILETIME (seen in 2.1.321, an internal
    # format: whatever cannot be read here leaves the verdict of the PID check as it is). A file
    # outlives its process, so the PID must run and, where both are readable, have that start time.
    function Find-RestartedSession($lock) {
        if (-not $lock.sessionId -or -not $lock.sessionsDir) { return 0 }
        if (-not (Test-Path -LiteralPath $lock.sessionsDir -PathType Container)) { return 0 }
        foreach ($file in @(Get-ChildItem -LiteralPath $lock.sessionsDir -Filter '*.json' -File -ErrorAction SilentlyContinue)) {
            try { $s = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json } catch { continue }
            if (-not $s -or "$($s.sessionId)" -ne "$($lock.sessionId)") { continue }
            $id = 0
            if (-not [int]::TryParse("$($s.pid)", [ref]$id) -or $id -le 0) { continue }
            $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
            if (-not $proc) { continue }
            try {
                $actual = $proc.StartTime
                if ($actual -and $s.procStart) {
                    $expected = [datetime]::FromFileTimeUtc([long]$s.procStart)
                    if ([Math]::Abs(($actual.ToUniversalTime() - $expected).TotalSeconds) -ge 1) { continue }
                }
            } catch { }
            return $id
        }
        0
    }

    # A folder with a .git of its own is a repo, or a worktree of another repo, when its .git is a
    # directory or names a gitdir outside this repo's common dir. With worktree_root: .. or a
    # worktree_root shared by several repos, such folders sit next to the package folders.
    function Test-ForeignGitFolder([string]$folder) {
        $dotGit = Join-Path $folder '.git'
        if (Test-Path -LiteralPath $dotGit -PathType Container) { return $true }
        if (-not (Test-Path -LiteralPath $dotGit -PathType Leaf)) { return $false }
        $gitdir = ([IO.File]::ReadAllText($dotGit) -replace '^\s*gitdir:\s*', '').Trim()
        if (-not $gitdir) { return $true }
        if (-not [IO.Path]::IsPathRooted($gitdir)) { $gitdir = Join-Path $folder $gitdir }
        -not (Test-UnderPath (Get-FullPath $gitdir) $commonDir)
    }

    # Top-level folder names under worktree_root that a path or command line points into.
    function Get-PackageNames([string[]]$texts) {
        $pattern = '(?i)' + [regex]::Escape($worktreeRoot) + '[\\/](?<name>[^\\/"''\s]+)'
        $names = @()
        foreach ($text in $texts) {
            if (-not $text) { continue }
            if ($onWindows) { $text = $text -replace '/', '\' }
            foreach ($m in [regex]::Matches($text, $pattern)) { $names += $m.Groups['name'].Value.ToLowerInvariant() }
        }
        @($names | Select-Object -Unique)
    }

    $keptLocks = @{}
    try {
        # 1. Locks: a dead session's package goes the way of Down.
        $linked = Get-LinkedWorktrees
        $lockFiles = if (Test-Path -LiteralPath $lockDir) { @(Get-ChildItem -LiteralPath $lockDir -Filter '*.json' -File) } else { @() }
        foreach ($file in $lockFiles) {
            $name = $file.BaseName.ToLowerInvariant()
            $keptLocks[$name] = 'cleanup failed'
            try {
                if ($name -notmatch '^[A-Za-z0-9][A-Za-z0-9-]*$') { throw "Lock $($file.FullName) does not name a package. Left in place." }
                $lock = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
                $reason = Get-DeadSessionReason $lock
                $heir = if ($reason) { Find-RestartedSession $lock } else { 0 }
                $held = $reason -and $lock.holder -and (Test-Path -LiteralPath $lock.holder -PathType Leaf)
                if ($held) {
                    $keptLocks[$name] = "held by $($lock.holder) (a fleet run between two turns)"
                    Add-Entry 'lock' $name $file.FullName 'skipped' $keptLocks[$name]
                    continue
                }
                if (-not $reason -or $heir) {
                    $keptLocks[$name] = if ($heir) { "session $($lock.sessionId) is alive as PID $heir (restarted; the lock names PID $($lock.sessionPid))" } else { "session $($lock.sessionPid) is alive" }
                    Add-Entry 'lock' $name $file.FullName 'skipped' $keptLocks[$name]
                    continue
                }
                $wt = Join-Path $worktreeRoot $file.BaseName
                $registered = @($linked | Where-Object { $_.Path -eq $wt })[0]
                $branch = if ($registered) { $registered.Branch } else { $lock.branch }
                [Console]::Error.WriteLine("worktree.ps1: lock $($file.FullName): $reason.")
                if ($registered -and (Test-Path -LiteralPath $wt)) {
                    $eap = $ErrorActionPreference
                    $ErrorActionPreference = 'Continue'
                    try {
                        $downArgs = @('-Action', 'Down', '-RepoRoot', $RepoRoot, '-Package', $file.BaseName)
                        if ($AdapterFile) { $downArgs += @('-AdapterFile', $AdapterFile) }
                        $out = @(& (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath @downArgs 2>&1 | ForEach-Object { "$_" })
                        $code = $LASTEXITCODE
                    } finally { $ErrorActionPreference = $eap }
                    foreach ($line in $out) { if ($line -like 'worktree.ps1:*') { [Console]::Error.WriteLine($line) } else { [Console]::Error.WriteLine("worktree.ps1: $line") } }
                    Add-StopEntries $out $name $reason $branch
                    if ($code -eq 0) { $keptLocks.Remove($name); continue }
                    $status = @(& git -C $wt status --porcelain)
                    if ($status) {
                        $keptLocks[$name] = 'worktree is dirty'
                        Add-Entry 'worktree' $name $wt 'skipped' "dirty, left for a human ($($status.Count) change(s): $(($status | Select-Object -First 5) -join '; '))" $branch
                        Add-Entry 'lock' $name $file.FullName 'skipped' "kept while worktree $wt is dirty"
                        continue
                    }
                    throw "Down for package $name failed: $((@($out | Where-Object { $_ -like 'worktree.ps1:*' }) -join ' ') -replace '^worktree\.ps1: ', '')"
                }
                # No registered worktree with a folder: stop what still runs there, then let the lock go.
                if (Test-UnderPath $RepoRoot $wt) { throw "$wt holds the main checkout. Nothing stopped." }
                if (Test-ForeignGitFolder $wt) { throw "$wt is a repo or a worktree of another repo. Nothing stopped." }
                $script:hostLines = @()
                Stop-WorktreeCompose $wt $file.BaseName $worktreeRoot
                Stop-FoundProcesses @(Get-WorktreeProcesses $wt)
                Add-StopEntries $hostLines $name $reason $branch
                if ($registered) {
                    Invoke-Git @('-C', $RepoRoot, 'worktree', 'prune') | Out-Null
                    Add-Entry 'worktree' $name $wt 'removed' "folder was gone; git worktree prune dropped the entry" $branch
                } elseif (Test-Path -LiteralPath $wt) {
                    Add-Entry 'worktree' $name $wt 'skipped' 'folder is no registered worktree; a remnant on disk (references/worktree.md, "Worktrees ohne Manifest und Reste auf der Platte")' $branch
                }
                Remove-Item -LiteralPath $file.FullName -Force
                Add-Entry 'lock' $name $file.FullName 'removed' $reason
                $keptLocks.Remove($name)
            } catch {
                Add-Failure 'lock' $name $file.FullName $_.Exception.Message
            }
        }

        # 2. Orphans: what points into a package folder that no registered worktree and no lock claims.
        $linked = Get-LinkedWorktrees
        $protection = {
            param([string]$name)
            $folder = Join-Path $worktreeRoot $name
            if ($name -notmatch $packagePattern) { return 'foreign' }
            if (Test-UnderPath $RepoRoot $folder) { return 'foreign' }
            if (Test-ForeignGitFolder $folder) { return 'foreign' }
            if ($keptLocks.ContainsKey($name)) { return "lock kept: $($keptLocks[$name])" }
            if (@($linked | Where-Object { $_.Path -eq $folder })) { return 'no lock (not created by Up)' }
            $null
        }

        foreach ($p in @(Get-WorktreeProcesses $worktreeRoot)) {
            $names = Get-PackageNames @($p.CommandLine, $p.Path, (Get-ProcessCwd $p.Id))
            if (-not $names -or @($names | Where-Object { & $protection $_ })) { continue }
            try {
                $script:hostLines = @()
                Stop-FoundProcesses @($p)
                Add-StopEntries $hostLines ($names -join ', ') 'orphan, no registered worktree and no lock' $null
            } catch {
                Add-Failure 'process' $p.Id $null $_.Exception.Message
            }
        }

        $compose = Get-ComposeProjects
        if (-not $compose.Reachable) {
            Add-Entry 'compose' $null $null 'skipped' $compose.Reason
        } else {
            foreach ($group in @($compose.Projects | Group-Object Name)) {
                $names = @()
                if ($group.Name -like "$composePrefix*") {
                    $dirs = @($group.Group | ForEach-Object { $_.WorkingDir } | Where-Object { $_ })
                    if (Test-ComposeNameMatchCounts $dirs $worktreeRoot) {
                        $names += $group.Name.Substring($composePrefix.Length).ToLowerInvariant()
                    } else {
                        Add-Entry 'compose' $group.Name $null 'skipped' "name matches ${composePrefix}<nr>, but working_dir $($dirs -join ', ') lies outside worktree_root"
                    }
                }
                $names = @(@($names) + @(Get-PackageNames @($group.Group | ForEach-Object { $_.WorkingDir })) | Select-Object -Unique)
                if (-not $names) { continue }
                $reasons = @($names | ForEach-Object { & $protection $_ } | Where-Object { $_ })
                if ($reasons) {
                    $ours = @($reasons | Where-Object { $_ -ne 'foreign' })
                    if ($ours) { Add-Entry 'compose' $group.Name $null 'skipped' ($ours -join '; ') }
                    continue
                }
                try {
                    $script:hostLines = @()
                    $own = @($names | Where-Object { (Get-ComposeProjectName $RepoRoot $_) -eq $group.Name })
                    Stop-ComposeProject $group.Name ([bool]$own)
                    foreach ($n in $own) { Set-ComposeLeftovers $n }
                    Add-StopEntries $hostLines ($names -join ', ') 'orphan, no registered worktree and no lock' $null
                } catch {
                    Add-Failure 'compose' $group.Name $null $_.Exception.Message
                }
            }

            # Images and volumes of packages whose Down is longer ago than the grace period.
            $leftoverDir = Split-Path -Parent (Get-LeftoverPath 'x')
            $notes = if (Test-Path -LiteralPath $leftoverDir) { @(Get-ChildItem -LiteralPath $leftoverDir -Filter '*.json' -File) } else { @() }
            foreach ($note in $notes) {
                $name = $note.BaseName
                $leftover = Get-ComposeProjectName $RepoRoot $name
                try {
                    $since = [long](Get-Content -LiteralPath $note.FullName -Raw | ConvertFrom-Json).since
                    if ($since -le 0) { throw "$($note.FullName) names no time. Nothing removed." }
                    if ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - $since -lt $leftoverHours * 3600) { continue }
                    if ((Test-Path -LiteralPath (Get-LockPath $RepoRoot $name)) -or (Test-Path -LiteralPath (Join-Path $worktreeRoot $name))) { continue }
                    if (@($compose.Projects | Where-Object { $_.Name -eq $leftover })) { continue }
                    $script:hostLines = @()
                    $gone = Remove-ComposeLeftovers $leftover $worktreeRoot
                    Add-StopEntries $hostLines $name "Down more than $leftoverHours hours ago" $null
                    if ($gone) { Remove-Item -LiteralPath $note.FullName -Force }
                } catch {
                    Add-Failure 'compose' $leftover $note.FullName $_.Exception.Message
                }
            }
        }

        # 3. Registered worktrees without lock are reported and left alone.
        foreach ($w in $linked) {
            if (-not (Test-UnderPath $w.Path $worktreeRoot)) { continue }
            $name = (Split-Path -Leaf $w.Path).ToLowerInvariant()
            if ((Split-Path -Parent $w.Path) -eq $worktreeRoot -and $keptLocks.ContainsKey($name)) { continue }
            Add-Entry 'worktree' $name $w.Path 'skipped' 'no lock (not created by Up)' $w.Branch
        }
    } catch {
        Add-Failure 'worktree' $null $null $_.Exception.Message
    }

    $done = @($entries | Where-Object { $_.action -ne 'skipped' }).Count
    if ($done) {
        [Console]::Error.WriteLine("worktree.ps1: CleanupStale: $done stopped or removed, $($entries.Count - $done) skipped.")
    } else {
        [Console]::Error.WriteLine("worktree.ps1: CleanupStale: nothing to do ($($entries.Count) skipped).")
    }
    [Console]::Out.WriteLine((ConvertTo-Json -InputObject @($entries) -Depth 3 -Compress))
    if ($failed) { exit 1 }
    exit 0
}

if ($Package -notmatch '^[A-Za-z0-9][A-Za-z0-9-]*$') { Fail "$Action needs -Package, a package number such as 494 (got '$Package')." }
$adapter = Read-Adapter $RepoRoot
$WorktreePath = Join-Path (Get-WorktreeRoot $adapter $RepoRoot) $Package
$project = Get-ComposeProjectName $RepoRoot $Package
$lockPath = Get-LockPath $RepoRoot $Package

if ($Action -eq 'Up') {
    $dotted = @($WorktreePath -split '[\\/]' | Where-Object { $_ -like '.*' })
    if ($dotted) { Fail "$WorktreePath contains the dot directory '$($dotted[0])'. worktree_root must not lie in one." }
    if (Test-Path -LiteralPath $lockPath) { Fail "Lock $lockPath already exists. Package $Package is taken; run Down or remove the stale lock first." }
    $pidGiven = $SessionPid -ne 0
    if (-not $pidGiven) {
        $SessionPid = Find-SessionPid
        if ($SessionPid -eq 0) { Fail 'No Claude session among the ancestors of this process. Pass -SessionPid with a PID that lives as long as the package.' }
    }
    $session = Get-Process -Id $SessionPid -ErrorAction SilentlyContinue
    if (-not $session) { Fail "Session PID $SessionPid is not running. The lock needs a PID that lives as long as the package." }
    # The session id survives a restart of the session process, the PID does not (BRIQNET,
    # 2026-11-12: a run went on under a new PID while its lock still named the old one). Claude
    # Code hands the id to its shells; it is recorded only when the lock owner is that session.
    $sessionId = $null
    $sessionsDir = $null
    if ($env:CLAUDE_CODE_SESSION_ID -and (-not $pidGiven -or "$env:CLAUDE_PID" -eq "$SessionPid")) {
        $sessionId = $env:CLAUDE_CODE_SESSION_ID
        $configDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.claude' }
        $sessionsDir = Join-Path $configDir 'sessions'
    }

    $LinkDirs = @(@(Split-List @($adapter['link_dirs'])) + @(Split-List @($adapter['always_link'])) | Select-Object -Unique)
    $EnvFiles = Split-List @($adapter['env_files'])
    $isolation = $null
    $port = $null
    $variables = @()
    # Old notation (adapter.md): a value starting with "keine" (German for none) means isolation: none-needed.
    if ($adapter['test_isolation_env'] -and $adapter['test_isolation_env'] -notmatch '^keine') {
        $isolation = $Package
        $variables += "$($adapter['test_isolation_env'])=$Package"
    }
    if ($adapter['port_env']) {
        $port = Get-FreePort
        $variables += "$($adapter['port_env'])=$port"
    }
    $variables += "COMPOSE_PROJECT_NAME=$project"
    $envSettings = @(foreach ($file in $EnvFiles) {
        foreach ($v in $variables) { $name, $value = $v -split '=', 2; [pscustomobject]@{ File = $file; Name = $name; Value = $value } }
    })
    $warnings = @()
    if (-not $EnvFiles) {
        # No env file to carry the values; creating one would leave an untracked file in the worktree.
        $warnings += "The adapter names no env_files, so $(($variables | ForEach-Object { ($_ -split '=')[0] }) -join ', ') went into no file. Set them in the environment of what you start in the worktree."
        foreach ($w in $warnings) { [Console]::Error.WriteLine("worktree.ps1: $w") }
    }
}

if ($Action -eq 'Down') {
    $linked = @(Invoke-Git @('-C', $RepoRoot, 'worktree', 'list', '--porcelain') | Where-Object { $_ -like 'worktree *' } |
        ForEach-Object { Get-FullPath $_.Substring(9) } | Select-Object -Skip 1)
    # #106: git already removed the worktree (a Down from a shell that stood in it), but the lock
    # and maybe an empty folder are left. Only a missing or empty folder that is no link goes, never
    # recursively; anything else stays with its lock and is named.
    $known = ($linked -contains $WorktreePath) -and (Test-Path -LiteralPath $WorktreePath)
    if (-not $known -and (Test-Path -LiteralPath $lockPath)) {
        if (Test-UnderPath $RepoRoot $WorktreePath) { Fail "$WorktreePath holds the main checkout. Nothing stopped, lock $lockPath left in place." }
        if (Test-Path -LiteralPath $WorktreePath) {
            if (Test-ReparsePoint $WorktreePath) { Fail "$WorktreePath is a link and no worktree git knows. Lock $lockPath and the link left in place." }
            if (@(Get-ChildItem -LiteralPath $WorktreePath -Force).Count) { Fail "$WorktreePath is no worktree git knows and not empty. Lock $lockPath and the folder left in place; look at it by hand." }
        }
        Stop-WorktreeCompose $WorktreePath $Package (Get-WorktreeRoot $adapter $RepoRoot)
        Stop-FoundProcesses @(Get-WorktreeProcesses $WorktreePath)
        if ($linked -contains $WorktreePath) { Invoke-Git @('-C', $RepoRoot, 'worktree', 'prune') | Out-Null }
        if (Test-Path -LiteralPath $WorktreePath) { [IO.Directory]::Delete($WorktreePath, $false) }
        Write-Host "Worktree was gone from git: $WorktreePath"
        Remove-Item -LiteralPath $lockPath -Force
        Write-Host "Lock removed: $lockPath"
        exit 0
    }
    if (-not (Test-Path -LiteralPath $WorktreePath)) { Fail "$WorktreePath does not exist." }
    # A wrong -Package or worktree_root must not point the path boundary at the main checkout or a
    # foreign folder: stop nothing unless the path is a linked worktree this script created.
    if ($linked -notcontains $WorktreePath) { Fail "$WorktreePath is not a linked worktree of $RepoRoot. Nothing stopped, nothing removed." }
    if (-not (Test-Path -LiteralPath (Get-ManifestPath $WorktreePath))) { Fail "No manifest for $WorktreePath - this worktree was not created by worktree.ps1. Nothing stopped, nothing removed." }
    # Stop what clearly belongs to the worktree before anything is removed.
    Stop-WorktreeCompose $WorktreePath $Package (Get-WorktreeRoot $adapter $RepoRoot)
    $found = @(Get-WorktreeProcesses $WorktreePath)
    Stop-FoundProcesses $found
    if (-not $found) { Write-Host 'Processes: none ran in this worktree.' }
}

if ($Action -eq 'Up') {
    if ($Detach) {
        if ($Branch) { Fail '-Detach takes no -Branch: the worktree stands on a detached HEAD at -From.' }
        if (-not $From) { Fail '-Detach needs -From, the commit the detached HEAD stands on.' }
    } elseif (-not $Branch) { Fail "$Action needs -Branch." }
    if (Test-Path -LiteralPath $WorktreePath) { Fail "$WorktreePath already exists. Not reusing or overwriting it." }
    $leftoverNote = Get-LeftoverPath $Package
    if (Test-Path -LiteralPath $leftoverNote) { Remove-Item -LiteralPath $leftoverNote -Force }

    # Check every input before the worktree exists, so a bad call leaves nothing behind.
    foreach ($dir in $LinkDirs) {
        $target = Join-Path $RepoRoot $dir
        if (-not (Test-Path -LiteralPath $target -PathType Container)) { Fail "Link target $target does not exist in the main checkout." }
    }
    foreach ($file in $EnvFiles) {
        $source = Join-Path $RepoRoot $file
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { Fail "Env file $source does not exist in the main checkout." }
    }

    if ($Detach) {
        Invoke-Git @('-C', $RepoRoot, 'worktree', 'add', '--detach', $WorktreePath, $From) | Out-Null
    } else {
        & git -C $RepoRoot rev-parse --verify --quiet "refs/heads/$Branch" | Out-Null
        if ($LASTEXITCODE -eq 0) {
            Invoke-Git @('-C', $RepoRoot, 'worktree', 'add', $WorktreePath, $Branch) | Out-Null
        } else {
            if (-not $From) { Fail "Branch $Branch does not exist and no -From was given." }
            Invoke-Git @('-C', $RepoRoot, 'worktree', 'add', $WorktreePath, '-b', $Branch, $From) | Out-Null
        }
    }

    foreach ($file in $EnvFiles) {
        $dest = Join-Path $WorktreePath $file
        if (Test-Path -LiteralPath $dest) { Fail "$dest is already in the worktree (tracked?). Not overwriting it." }
        # The folder of an env file may hold nothing tracked and then is missing in the checkout.
        $parent = Split-Path -Parent $dest
        if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
        Copy-Item -LiteralPath (Join-Path $RepoRoot $file) -Destination $dest
    }
    foreach ($setting in $envSettings) {
        $dest = Join-Path $WorktreePath $setting.File
        $text = [IO.File]::ReadAllText($dest)
        $line = "$($setting.Name)=$($setting.Value)"
        $pattern = "(?m)^$([regex]::Escape($setting.Name))=.*$"
        if ($text -match $pattern) {
            $text = [regex]::Replace($text, $pattern, $line.Replace('$', '$$'))
        } else {
            if ($text -and -not $text.EndsWith("`n")) { $text += [Environment]::NewLine }
            $text += $line + [Environment]::NewLine
        }
        [IO.File]::WriteAllText($dest, $text, (New-Object Text.UTF8Encoding $false))
    }

    # The manifest is written after every link, so a failure halfway still lets Down find them.
    $manifestPath = Get-ManifestPath $WorktreePath
    $links = @()
    Save-Manifest $manifestPath $links
    foreach ($dir in $LinkDirs) {
        $link = Join-Path $WorktreePath $dir
        $target = Get-FullPath (Join-Path $RepoRoot $dir)
        if (Test-Path -LiteralPath $link) { Fail "$link already exists in the worktree. Not linking over it." }
        $parent = Split-Path -Parent $link
        if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
        $type = if ($onWindows) { 'Junction' } else { 'SymbolicLink' }
        New-Item -ItemType $type -Path $link -Target $target | Out-Null
        $links += [pscustomobject]@{ path = $link; target = $target }
        Save-Manifest $manifestPath $links
    }

    foreach ($entry in $links) {
        if (-not (Test-Path -LiteralPath $entry.path)) { Fail "$($entry.path) is missing after linking." }
        if (-not (Test-ReparsePoint $entry.path)) { Fail "$($entry.path) is a real folder, not a link (copied instead of linked?). Stop the package and report it; do not fix it by hand." }
        $actual = Get-LinkTarget $entry.path
        if ($actual -ne $entry.target) { Fail "$($entry.path) points to '$actual', expected '$($entry.target)'." }
    }

    $started = $null
    try { $started = $session.StartTime.ToString('o') } catch { }
    # A run of the fleet driver (claude -p) has no process between its turns; the driver names a
    # holder file that lives as long as the epic (flotte, acceptance of #14, finding 3).
    $holder = if ($env:EPIC_LOCK_HOLDER) { $env:EPIC_LOCK_HOLDER } else { $null }
    $lock = [ordered]@{
        package = $Package; branch = $Branch; sessionPid = $SessionPid; sessionStarted = $started
        sessionId = $sessionId; sessionsDir = $sessionsDir; holder = $holder
        created = (Get-Date).ToString('o'); worktree = $WorktreePath; repoRoot = $RepoRoot
        port = $port; project = $project
    }
    $lockDir = Split-Path -Parent $lockPath
    if (-not (Test-Path -LiteralPath $lockDir)) { New-Item -ItemType Directory -Path $lockDir | Out-Null }
    [IO.File]::WriteAllText($lockPath, (ConvertTo-Json -InputObject $lock), (New-Object Text.UTF8Encoding $false))
    [Console]::Error.WriteLine("worktree.ps1: worktree ready: $WorktreePath on $Branch, $($links.Count) link(s), $($EnvFiles.Count) env file(s), lock $lockPath.")
    $result = [ordered]@{
        path = $WorktreePath; branch = $Branch; port = $port; isolation = $isolation; project = $project
        envFiles = @($EnvFiles | ForEach-Object { Join-Path $WorktreePath $_ }); lock = $lockPath
        sessionPid = $SessionPid; warnings = @($warnings)
    }
    [Console]::Out.WriteLine((ConvertTo-Json -InputObject $result -Compress))
    exit 0
}

# The second half of Down
if (-not (Test-Path -LiteralPath $WorktreePath)) { Fail "$WorktreePath does not exist." }

# 1. Clean? A dirty worktree stays for a human to look at.
$status = Invoke-Git @('-C', $WorktreePath, 'status', '--porcelain')
if ($status) { Fail "$WorktreePath is not clean. Leaving it in place; the package counts as not accepted:`n$($status -join "`n")" }

# 2. Remove the links this run created, one by one, never recursively.
$manifestPath = Get-ManifestPath $WorktreePath
if (-not (Test-Path -LiteralPath $manifestPath)) { Fail "No manifest at $manifestPath - this worktree was not created by worktree.ps1. Nothing removed." }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
foreach ($entry in @($manifest.links)) {
    if (-not (Test-Path -LiteralPath $entry.path)) { continue }
    if (-not (Test-ReparsePoint $entry.path)) { Fail "$($entry.path) is listed as a link but is a real folder. Nothing removed from here on." }
    $before = @(Get-ChildItem -LiteralPath $entry.target -Force).Count
    # recursive=false cannot walk through the link: either the link goes, or the call throws.
    [IO.Directory]::Delete($entry.path, $false)
    if (Test-Path -LiteralPath $entry.path) { Fail "$($entry.path) is still there after removing the link." }
    $after = @(Get-ChildItem -LiteralPath $entry.target -Force).Count
    if ($after -ne $before) { Fail "$($entry.target) had $before entries before removing the link and $after after. Check the main checkout now." }
}

# 3. No reparse point may be left before anything is deleted recursively.
$left = Get-ReparsePoints $WorktreePath
if ($left) { Fail "Reparse points this run did not create are left; nothing deleted:`n$(($left | ForEach-Object FullName) -join "`n")" }

# 4. Let git remove the worktree, without --force.
Invoke-Git @('-C', $RepoRoot, 'worktree', 'remove', $WorktreePath) | Out-Null

# 5. Whatever git left behind goes only after a fresh check for reparse points.
if (Test-Path -LiteralPath $WorktreePath) {
    $left = Get-ReparsePoints $WorktreePath
    if ($left) { Fail "Reparse points left in the shell of ${WorktreePath}; not deleting it:`n$(($left | ForEach-Object FullName) -join "`n")" }
    Remove-Item -LiteralPath $WorktreePath -Recurse -Force -Confirm:$false
}

Write-Host "Worktree removed: $WorktreePath"
if (Test-Path -LiteralPath $lockPath) {
    Remove-Item -LiteralPath $lockPath -Force
    Write-Host "Lock removed: $lockPath"
} else {
    Write-Host "No lock at $lockPath."
}
exit 0
