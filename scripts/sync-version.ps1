[CmdletBinding()]
param(
    [string]$Version = '',
    [switch]$Check,
    [string]$RootDir = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Test-SemVersionText([string]$Value) {
    if (-not $Value -or $Value -notmatch '^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$') { return $false }
    foreach ($part in ($Value -split '\.')) {
        if ([int]$part -gt 65535) { return $false }
    }
    return $true
}

function Get-BloodVersionField([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "缺少包清单：$Path" }
    $text = [IO.File]::ReadAllText($Path)
    if ($text -notmatch '(?m)^\s*version:\s*"([^"]+)"\s*$') { throw "$Path 缺少有效 version 字段。" }
    return $Matches[1]
}

function Set-BloodVersionField([string]$Path, [string]$NewVersion) {
    $text = [IO.File]::ReadAllText($Path)
    $pattern = '(?m)^(\s*version:\s*")[^"]+("\s*)$'
    $matches = [regex]::Matches($text, $pattern)
    if ($matches.Count -ne 1) { throw "$Path 的 version 字段数量异常（$($matches.Count)），拒绝修改。" }
    $m = $matches[0]
    $next = $text.Substring(0, $m.Index) + $m.Groups[1].Value + $NewVersion + $m.Groups[2].Value + $text.Substring($m.Index + $m.Length)
    [IO.File]::WriteAllText($Path, $next, [Text.UTF8Encoding]::new($false))
}

function Assert-VersionConsistency([string]$RootDir, [string]$ExpectedVersion = '') {
    $rootFull = (Resolve-Path $RootDir).Path
    $rootVersion = Get-BloodVersionField (Join-Path $rootFull 'package.blood')
    if (-not (Test-SemVersionText $rootVersion)) { throw "根产品版本不是合法 SemVer X.Y.Z（每段 <=65535）：$rootVersion" }
    if ($ExpectedVersion -and $rootVersion -ne $ExpectedVersion) { throw "根产品版本 $rootVersion 与期望版本 $ExpectedVersion 不一致。" }

    $observed = [System.Collections.Generic.List[object]]::new()
    foreach ($rel in @('native/package.blood', 'dll/package.blood')) {
        $observed.Add([pscustomobject]@{ source = $rel; version = (Get-BloodVersionField (Join-Path $rootFull $rel.Replace('/', '\'))) })
    }
    $uiPkgPath = Join-Path $rootFull 'ui\package.json'
    $uiLockPath = Join-Path $rootFull 'ui\package-lock.json'
    if (-not (Test-Path -LiteralPath $uiPkgPath -PathType Leaf) -or -not (Test-Path -LiteralPath $uiLockPath -PathType Leaf)) { throw '缺少前端 package.json 或 package-lock.json。' }
    $uiPkg = Get-Content -LiteralPath $uiPkgPath -Raw -Encoding utf8 | ConvertFrom-Json
    $uiLock = Get-Content -LiteralPath $uiLockPath -Raw -Encoding utf8 | ConvertFrom-Json -AsHashtable
    $lockRoot = $uiLock['packages']['']
    $observed.Add([pscustomobject]@{ source = 'ui/package.json.version'; version = [string]$uiPkg.version })
    $observed.Add([pscustomobject]@{ source = 'ui/package-lock.json.version'; version = [string]$uiLock['version'] })
    $observed.Add([pscustomobject]@{ source = "ui/package-lock.json.packages[''].version"; version = $(if ($lockRoot) { [string]$lockRoot['version'] } else { '<missing>' }) })

    $bad = @($observed | Where-Object { $_.version -ne $rootVersion } | ForEach-Object { "$($_.source)=$($_.version)" })
    if ($bad.Count -gt 0) { throw "多模块版本与根版本 $rootVersion 不一致：$($bad -join ', ')" }
    return $rootVersion
}

function Invoke-VersionSync([string]$RootDir, [string]$Version, [bool]$Check) {
    if ($Check) {
        if ($Version -and -not (Test-SemVersionText $Version)) { throw "版本号不合法（要求 X.Y.Z 且每段 <=65535）：$Version" }
        $v = Assert-VersionConsistency $RootDir $Version
        Write-Host "版本一致性检查通过：$v"
        return $v
    }
    if (-not (Test-SemVersionText $Version)) { throw "同步版本号不合法（要求 X.Y.Z、无前导零且每段 <=65535）：$Version" }

    $rootFull = (Resolve-Path $RootDir).Path
    $bloodFiles = @('package.blood', 'native\package.blood', 'dll\package.blood') | ForEach-Object { Join-Path $rootFull $_ }
    $pattern = '(?m)^(\s*version:\s*")[^"]+("\s*)$'
    foreach ($p in $bloodFiles) {
        if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "缺少包清单：$p" }
        if ([regex]::Matches([IO.File]::ReadAllText($p), $pattern).Count -ne 1) { throw "$p 的 version 字段格式异常，拒绝修改。" }
    }

    foreach ($p in $bloodFiles) { Set-BloodVersionField $p $Version }
    $npmCmd = Get-Command npm.cmd -ErrorAction Stop | Select-Object -First 1 -ExpandProperty Source
    $uiDir = Join-Path $rootFull 'ui'
    $curUiVersion = [string]((Get-Content -LiteralPath (Join-Path $uiDir 'package.json') -Raw -Encoding utf8 | ConvertFrom-Json).version)
    Push-Location $uiDir
    try {
        if ($curUiVersion -ne $Version) {
            & $npmCmd version $Version --no-git-tag-version --ignore-scripts --no-audit --no-fund | Out-Host
            if ($LASTEXITCODE -ne 0) { throw "npm version 同步前端与锁文件失败（rc=$LASTEXITCODE）。" }
        }
        # 幂等修复：npm version 在版本未变时会拒绝执行，因此仅用 package-lock-only 校准锁元数据到 package.json 版本。
        & $npmCmd install --package-lock-only --ignore-scripts --no-audit --no-fund | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "npm package-lock-only 校准锁文件失败（rc=$LASTEXITCODE）。" }
    } finally {
        Pop-Location
    }
    Assert-VersionConsistency $rootFull $Version | Out-Null
    Write-Host "已将根、native、dll、ui/package.json 与锁文件版本同步为 $Version（未创建 git 提交或标签，请单独提交后打带注释标签 v$Version）。"
    return $Version
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        $root = if ($RootDir) { $RootDir } else { Join-Path $PSScriptRoot '..' }
        Invoke-VersionSync $root $Version ([bool]$Check) | Out-Null
        exit 0
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
}
