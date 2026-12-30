$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot '..\sync-version.ps1')
. (Join-Path $PSScriptRoot '..\release-guard.ps1')

$RepoRootForFixtures = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$SyncScript = Join-Path $RepoRootForFixtures 'scripts\sync-version.ps1'
$GuardScript = Join-Path $RepoRootForFixtures 'scripts\release-guard.ps1'

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw "断言失败：$Message" }
}

function Assert-Throws([scriptblock]$Action, [string]$ExpectedPattern, [string]$Label) {
    $threw = $false
    $msg = ''
    try { & $Action | Out-Null } catch { $threw = $true; $msg = $_.Exception.Message }
    Assert-True $threw "$Label 应当失败"
    if ($ExpectedPattern) { Assert-True ($msg -match $ExpectedPattern) "$Label 错误应匹配 $ExpectedPattern，实际：$msg" }
}

function Assert-InTestDir([string]$Dir) {
    $full = [IO.Path]::GetFullPath($Dir)
    if (-not $full.StartsWith($script:TempWorkPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "拒绝在临时测试目录之外执行修改性 git 命令：$full"
    }
    return $full
}

function Invoke-FixtureGit([string]$Dir, [string[]]$GitArgs) {
    $safeDir = Assert-InTestDir $Dir
    $out = & git -C $safeDir @GitArgs 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "测试 git 失败（$GitArgs，rc=$LASTEXITCODE）：$out" }
    return $out.Trim()
}

function Copy-VersionFixtures([string]$DestRoot) {
    foreach ($rel in 'package.blood', 'native\package.blood', 'dll\package.blood', 'ui\package.json', 'ui\package-lock.json') {
        $dst = Join-Path $DestRoot $rel
        New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $RepoRootForFixtures $rel) -Destination $dst -Force
    }
}

$script:TempWorkPrefix = [IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-ver-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8)))).TrimEnd('\') + '\'
$work = $script:TempWorkPrefix.TrimEnd('\')
New-Item -ItemType Directory -Path $work -Force | Out-Null
$savedGhEnv = @{}
foreach ($envKey in 'GITHUB_ACTIONS', 'GITHUB_REF', 'GITHUB_REF_NAME', 'GITHUB_SHA') {
    $savedGhEnv[$envKey] = [Environment]::GetEnvironmentVariable($envKey)
    [Environment]::SetEnvironmentVariable($envKey, $null)
}
try {
    $pwshExe = (Get-Command pwsh -ErrorAction Stop).Source

    # A. 多模块版本同步与 -Check 失败路径
    $fx = Join-Path $work 'sync-fx'
    Copy-VersionFixtures $fx
    [void](Invoke-FixtureGit $fx @('init', '-q'))
    [void](Invoke-FixtureGit $fx @('config', 'user.name', 'Fixture'))
    [void](Invoke-FixtureGit $fx @('config', 'user.email', 'fixture@example.invalid'))
    [void](Invoke-FixtureGit $fx @('add', '.'))
    [void](Invoke-FixtureGit $fx @('commit', '-qm', 'base'))
    $headBefore = Invoke-FixtureGit $fx @('rev-parse', 'HEAD')

    & $pwshExe -NoProfile -File $SyncScript -RootDir $fx -Version '0.3.4' | Out-Host
    Assert-True ($LASTEXITCODE -eq 0) '0.3.4 同步应退出 0'
    & $pwshExe -NoProfile -File $SyncScript -RootDir $fx -Check | Out-Host
    Assert-True ($LASTEXITCODE -eq 0) '同步后 -Check 应退出 0'
    Assert-True ((Get-BloodVersionField (Join-Path $fx 'package.blood')) -eq '0.3.4') '根 Blood 版本已同步'
    Assert-True ((Get-BloodVersionField (Join-Path $fx 'dll\package.blood')) -eq '0.3.4') 'dll 版本已同步'
    $lockNow = Get-Content (Join-Path $fx 'ui\package-lock.json') -Raw | ConvertFrom-Json -AsHashtable
    Assert-True ($lockNow['version'] -eq '0.3.4' -and $lockNow['packages']['']['version'] -eq '0.3.4') '锁文件两处版本已同步'
    Assert-True ((Invoke-FixtureGit $fx @('rev-parse', 'HEAD')) -eq $headBefore) '同步不得创建 git 提交'
    Assert-True ((Invoke-FixtureGit $fx @('tag', '--list')) -eq '') '同步不得创建 git 标签'

    # 锁文件 root 子项不一致时 -Check 非零退出
    $lockPath = Join-Path $fx 'ui\package-lock.json'
    $lockNow['packages']['']['version'] = '9.9.9'
    [IO.File]::WriteAllText($lockPath, ($lockNow | ConvertTo-Json -Depth 20) + "`n", [Text.UTF8Encoding]::new($false))
    & $pwshExe -NoProfile -File $SyncScript -RootDir $fx -Check *> $null
    Assert-True ($LASTEXITCODE -ne 0) "子版本不一致时 -Check 必须非零退出：$LASTEXITCODE"
    Assert-Throws { Assert-VersionConsistency $fx } '不一致' 'Assert-VersionConsistency 捕获 packages[""] 差异'
    # 重新同步修复
    & $pwshExe -NoProfile -File $SyncScript -RootDir $fx -Version '0.3.4' *> $null
    Assert-True ($LASTEXITCODE -eq 0 -and (Assert-VersionConsistency $fx '0.3.4') -eq '0.3.4') '重新同步后恢复一致'

    # 非法目标版本在写任何文件之前失败
    $beforeHashes = @{}
    foreach ($rel in 'package.blood', 'native\package.blood', 'dll\package.blood', 'ui\package.json', 'ui\package-lock.json') {
        $beforeHashes[$rel] = (Get-FileHash (Join-Path $fx $rel)).Hash
    }
    foreach ($badVer in 'v0.3.5', '0.3', '01.2.3', '0.3.0-beta', '65536.0.1', '0.3.0;exit') {
        & $pwshExe -NoProfile -File $SyncScript -RootDir $fx -Version $badVer *> $null
        Assert-True ($LASTEXITCODE -eq 1) "非法版本 $badVer 必须以退出码 1 失败（实际 $LASTEXITCODE）"
    }
    foreach ($rel in $beforeHashes.Keys) {
        Assert-True ((Get-FileHash (Join-Path $fx $rel)).Hash -eq $beforeHashes[$rel]) "非法版本尝试不得改动文件：$rel"
    }

    # B. 发布标签守卫（仅在合成 git 仓库内创建测试引用）
    $gr = Join-Path $work 'guard-repo'
    Copy-VersionFixtures $gr
    # 复制件由本测试固定到断言的 0.2.1，避免跟随仓库当前产品版本漂移
    Invoke-VersionSync -RootDir $gr -Version '0.2.1' -Check $false | Out-Null
    [void](Invoke-FixtureGit $gr @('init', '-q'))
    [void](Invoke-FixtureGit $gr @('config', 'user.name', 'Fixture'))
    [void](Invoke-FixtureGit $gr @('config', 'user.email', 'fixture@example.invalid'))
    [void](Invoke-FixtureGit $gr @('add', '.'))
    [void](Invoke-FixtureGit $gr @('commit', '-qm', 'A'))
    [void](Invoke-FixtureGit $gr @('branch', '-M', 'main'))
    $A = Invoke-FixtureGit $gr @('rev-parse', 'HEAD')
    [void](Invoke-FixtureGit $gr @('update-ref', 'refs/remotes/origin/main', $A))

    [void](Invoke-FixtureGit $gr @('tag', '-a', 'v0.2.1', '-m', 'release 0.2.1', $A))
    [void](Invoke-FixtureGit $gr @('checkout', '-q', '--detach', $A))

    $sumPath = Join-Path $work 'guard-summary.json'
    & $pwshExe -NoProfile -File $GuardScript -RepoRoot $gr -Tag 'v0.2.1' -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead -SummaryPath $sumPath | Out-Host
    Assert-True ($LASTEXITCODE -eq 0) '合法带注释 main 标签守卫子进程应退出 0'
    $sum = Get-Content $sumPath -Raw -Encoding utf8 | ConvertFrom-Json
    Assert-True ($sum.ok -and $sum.version -eq '0.2.1' -and $sum.commit -eq $A) '守卫摘要内容正确'

    # 轻量标签必须被拒绝
    [void](Invoke-FixtureGit $gr @('tag', 'v0.2.2', $A))
    Assert-Throws { Invoke-ReleaseGuard -Tag 'v0.2.2' -RepoRoot $gr -MainRef 'refs/remotes/origin/main' } '带注释' '轻量标签拒绝'
    & $pwshExe -NoProfile -File $GuardScript -RepoRoot $gr -Tag 'v0.2.2' -MainRef 'refs/remotes/origin/main' *> $null
    Assert-True ($LASTEXITCODE -eq 1) '轻量标签子进程退出码必须为 1'

    # 非法标签格式
    foreach ($badTag in 'v0.2', 'v01.2.3', 'v0.2.1-rc1', 'V0.2.1', 'v65536.0.0', '0.2.1') {
        Assert-Throws { Invoke-ReleaseGuard -Tag $badTag -RepoRoot $gr -MainRef 'refs/remotes/origin/main' } '标签名|超出允许范围' "非法标签格式 $badTag"
    }

    # 未合并到 main 的分支提交上的合法注释标签必须被拒绝
    [void](Invoke-FixtureGit $gr @('checkout', '-q', '-b', 'fixture-side', $A))
    [IO.File]::WriteAllText((Join-Path $gr 'side.txt'), 'side commit', [Text.UTF8Encoding]::new($false))
    [void](Invoke-FixtureGit $gr @('add', 'side.txt'))
    [void](Invoke-FixtureGit $gr @('commit', '-qm', 'B'))
    $B = Invoke-FixtureGit $gr @('rev-parse', 'HEAD')
    [void](Invoke-FixtureGit $gr @('tag', '-a', 'v0.2.9', '-m', 'unmerged', $B))
    [void](Invoke-FixtureGit $gr @('checkout', '-q', '--detach', $A))
    Assert-Throws { Invoke-ReleaseGuard -Tag 'v0.2.9' -RepoRoot $gr -MainRef 'refs/remotes/origin/main' } '不在.*已合并历史' '未合并分支提交拒绝发布'

    # 注释标签在 main 但版本与产品版本不一致
    [void](Invoke-FixtureGit $gr @('tag', '-a', 'v0.2.8', '-m', 'mismatch', $A))
    Assert-Throws { Invoke-ReleaseGuard -Tag 'v0.2.8' -RepoRoot $gr -MainRef 'refs/remotes/origin/main' } '不一致' '标签版本与产品版本不一致'

    # 提交与 HEAD 一致性
    Assert-Throws { Invoke-ReleaseGuard -Tag 'v0.2.1' -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $B } '不一致' 'ExpectedCommit 不符'
    [void](Invoke-FixtureGit $gr @('checkout', '-q', '--detach', $B))
    Assert-Throws { Invoke-ReleaseGuard -Tag 'v0.2.1' -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -CheckHead } 'HEAD' 'HEAD 与标签提交不符'
    [void](Invoke-FixtureGit $gr @('checkout', '-q', '--detach', $A))

    # GITHUB_ACTIONS=true 且 GITHUB_REF 非标签时拒绝
    $savedGa = $env:GITHUB_ACTIONS; $savedRef = $env:GITHUB_REF
    try {
        $env:GITHUB_ACTIONS = 'true'; $env:GITHUB_REF = 'refs/heads/main'
        Assert-Throws { Invoke-ReleaseGuard -Tag 'v0.2.1' -RepoRoot $gr -MainRef 'refs/remotes/origin/main' } 'GITHUB_REF' '非标签 ref 拒绝'
    } finally {
        if ($null -eq $savedGa) { Remove-Item Env:GITHUB_ACTIONS -ErrorAction SilentlyContinue } else { $env:GITHUB_ACTIONS = $savedGa }
        if ($null -eq $savedRef) { Remove-Item Env:GITHUB_REF -ErrorAction SilentlyContinue } else { $env:GITHUB_REF = $savedRef }
    }

    Write-Host 'PASS version-release.test.ps1'
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($envKey in $savedGhEnv.Keys) { [Environment]::SetEnvironmentVariable($envKey, $savedGhEnv[$envKey]) }
}
