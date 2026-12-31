[CmdletBinding()]
param(
    [string]$Tag = '',
    [string]$RepoRoot = '',
    [string]$MainRef = 'origin/main',
    [string]$ExpectedCommit = '',
    [string]$SummaryPath = '',
    [switch]$CheckHead
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot 'sync-version.ps1')

function Invoke-GitReadOnly([string[]]$GitArgs, [string]$WorkingDir) {
    $out = & git -C $WorkingDir @GitArgs 2>&1 | Out-String
    return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $out.Trim() }
}

function Invoke-ReleaseGuard([string]$Tag, [string]$RepoRoot, [string]$MainRef = 'origin/main', [string]$ExpectedCommit = '', [string]$SummaryPath = '', [bool]$CheckHead = $false) {
    if ($env:GITHUB_ACTIONS -eq 'true') {
        if (-not $env:GITHUB_REF -or -not $env:GITHUB_REF.StartsWith('refs/tags/', [StringComparison]::Ordinal)) { throw "GITHUB_REF 必须是标签引用（refs/tags/*），实际：$env:GITHUB_REF" }
        if (-not $Tag) { $Tag = $env:GITHUB_REF_NAME }
        if (-not $ExpectedCommit) { $ExpectedCommit = $env:GITHUB_SHA }
    }
    if (-not $Tag -or $Tag -cnotmatch '^v(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$') {
        throw "标签名必须是合法的 vX.Y.Z（SemVer 三段、无前导零、不含预发布后缀）：$Tag"
    }
    $version = $Tag.Substring(1)
    if (-not (Test-SemVersionText $version)) { throw "标签版本超出允许范围（每段 <=65535）：$Tag" }
    if (-not $MainRef -or $MainRef.StartsWith('-') -or $MainRef -match '\s') { throw "MainRef 参数不合法：$MainRef" }

    $root = (Resolve-Path $RepoRoot).Path
    $tagRef = "refs/tags/$Tag"
    $objRes = Invoke-GitReadOnly @('rev-parse', '--verify', '--quiet', $tagRef) $root
    if ($objRes.ExitCode -ne 0 -or -not $objRes.Output) { throw "本地不存在标签引用：$tagRef" }
    $tagObjSha = $objRes.Output

    $typeRes = Invoke-GitReadOnly @('cat-file', '-t', $tagRef) $root
    if ($typeRes.ExitCode -ne 0 -or $typeRes.Output -ne 'tag') { throw "标签 $Tag 必须是带注释的 annotated tag（git 对象类型应为 tag，实际 $($typeRes.Output)），拒绝轻量标签。" }
    $msgRes = Invoke-GitReadOnly @('for-each-ref', $tagRef, '--format=%(contents)') $root
    if ($msgRes.ExitCode -ne 0 -or -not $msgRes.Output.Trim()) { throw "带注释标签 $Tag 缺少说明正文。" }

    $peelRes = Invoke-GitReadOnly @('rev-parse', "$tagRef^{}") $root
    if ($peelRes.ExitCode -ne 0 -or $peelRes.Output -cnotmatch '^[0-9a-f]{40}$') { throw "无法解析标签 $Tag 指向的提交。" }
    $commit = $peelRes.Output.ToLowerInvariant()
    $commitType = Invoke-GitReadOnly @('cat-file', '-t', $commit) $root
    if ($commitType.Output -ne 'commit') { throw "标签 $Tag 未指向 commit 对象。" }

    if ($ExpectedCommit -and $commit -ne $ExpectedCommit.ToLowerInvariant()) {
        throw "标签 $Tag 指向提交 $commit 与期望提交 $ExpectedCommit 不一致。"
    }
    if ($CheckHead) {
        $headRes = Invoke-GitReadOnly @('rev-parse', 'HEAD') $root
        if ($headRes.ExitCode -ne 0 -or $headRes.Output.ToLowerInvariant() -ne $commit) { throw "当前检出 HEAD（$($headRes.Output)）与标签指向提交 $commit 不一致。" }
    }

    $mainRes = Invoke-GitReadOnly @('rev-parse', '--verify', '--quiet', $MainRef) $root
    if ($mainRes.ExitCode -ne 0 -or -not $mainRes.Output) { throw "无法解析 main 引用 $MainRef，请先获取 main 历史。" }
    $mainCommit = $mainRes.Output.ToLowerInvariant()
    $ancRes = Invoke-GitReadOnly @('merge-base', '--is-ancestor', $commit, $mainCommit) $root
    if ($ancRes.ExitCode -eq 1) { throw "标签提交 $commit 不在 $MainRef（main 已合并历史）中，禁止发布。" }
    if ($ancRes.ExitCode -ne 0) { throw "git merge-base 检查失败（rc=$($ancRes.ExitCode)）：$($ancRes.Output)" }

    Assert-VersionConsistency $root $version | Out-Null

    $android = Invoke-GitReadOnly @('ls-tree', '--name-only', $commit, '--', 'android/app/build.gradle.kts') $root
    if ($android.ExitCode -ne 0) { throw '无法核对标签中的安卓工程。' }
    $apk = $null
    $lines = @($msgRes.Output -split '\r?\n' | Where-Object { $_ -match '^Android-APK:' })
    if ($android.Output -or $lines.Count) {
        if ($lines.Count -ne 1 -or $lines[0] -cnotmatch '^Android-APK: ([0-9a-f]{64}) ([1-9][0-9]{0,9})$') {
            throw '标签说明须包含唯一一行 Android-APK: <小写 SHA-256> <字节数>。'
        }
        $apk = @{ sha256 = $Matches[1]; size = [int64]$Matches[2] }
    }

    $summary = [ordered]@{
        ok = $true
        apk = $apk
        tag = $Tag
        version = $version
        commit = $commit
        tag_object = $tagObjSha
        main_ref = $MainRef
        main_commit = $mainCommit
    }
    if ($SummaryPath) {
        $fullSummary = [IO.Path]::GetFullPath($SummaryPath)
        New-Item -ItemType Directory -Path (Split-Path -Parent $fullSummary) -Force | Out-Null
        [IO.File]::WriteAllText($fullSummary, ($summary | ConvertTo-Json -Depth 5) + "`n", [Text.UTF8Encoding]::new($false))
    }
    Write-Host ($summary | ConvertTo-Json -Compress)
    return $summary
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        $root = if ($RepoRoot) { $RepoRoot } else { Join-Path $PSScriptRoot '..' }
        $effectiveTag = if ($Tag) { $Tag } elseif ($env:GITHUB_REF_NAME) { $env:GITHUB_REF_NAME } else { '' }
        Invoke-ReleaseGuard -Tag $effectiveTag -RepoRoot $root -MainRef $MainRef -ExpectedCommit $ExpectedCommit -SummaryPath $SummaryPath -CheckHead ([bool]$CheckHead) | Out-Null
        exit 0
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
}
