[CmdletBinding()]
param(
    [string]$Tag = '',
    [string]$Repo = '',
    [string]$BundleDir = '',
    [string]$RepoRoot = '',
    [string]$MainRef = 'origin/main',
    [string]$ExpectedCommit = '',
    [switch]$CheckHead
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Snapshot before dot-sourcing: dot-sourced scripts bind their own param() in this script scope.
$script:PublishCli = [ordered]@{
    Tag = $Tag
    Repo = $Repo
    BundleDir = $BundleDir
    RepoRoot = $RepoRoot
    MainRef = $MainRef
    ExpectedCommit = $ExpectedCommit
    CheckHead = [bool]$CheckHead
}

. (Join-Path $PSScriptRoot 'package-release.ps1')
. (Join-Path $PSScriptRoot 'release-guard.ps1')

function Invoke-GhCli([string[]]$Arguments) {
    $ghCmd = Get-Command gh -ErrorAction Stop
    $raw = & $ghCmd.Source @Arguments 2>&1 | Out-String
    return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $raw }
}

function Invoke-GhApiJson([string]$Method, [string]$Path, [string]$InputFile = '', [switch]$AllowNotFound) {
    $argsList = @('api', '--method', $Method, $Path)
    if ($InputFile) { $argsList += @('--input', $InputFile) }
    $result = Invoke-GhCli $argsList
    if ($result.ExitCode -ne 0) {
        if ($AllowNotFound -and $result.Output -match 'HTTP 404') { return $null }
        $msg = $result.Output.Trim()
        if ($msg.Length -gt 600) { $msg = $msg.Substring(0, 600) }
        throw "gh api $Method $Path 失败（rc=$($result.ExitCode)）：$msg"
    }
    $text = $result.Output.Trim()
    if (-not $text) { return $null }
    return ($text | ConvertFrom-Json)
}

function Invoke-GhApiJsonBody([string]$Method, [string]$Path, $Payload) {
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-release-body-' + [guid]::NewGuid().ToString('N') + '.json')
    try {
        [IO.File]::WriteAllText($tmp, ($Payload | ConvertTo-Json -Depth 20) + "`n", [Text.UTF8Encoding]::new($false))
        return (Invoke-GhApiJson -Method $Method -Path $Path -InputFile $tmp)
    } finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
}

function Invoke-ReleaseAssetUpload([string]$Repo, [string]$Tag, [string[]]$Files) {
    $ghCmd = Get-Command gh -ErrorAction Stop
    $raw = & $ghCmd.Source release upload $Tag @Files --repo $Repo 2>&1 | Out-String
    $code = $LASTEXITCODE
    if ($code -ne 0) { throw "gh release upload 失败（rc=$code）：$($raw.Trim())" }
}

function Invoke-MylifeosReleasePublish([string]$Tag, [string]$Repo, [string]$BundleDir, [string]$RepoRoot, [string]$MainRef = 'origin/main', [string]$ExpectedCommit = '', [bool]$CheckHead = $true) {
    if (-not $Repo -or $Repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw "Repo 参数必须是 owner/name：$Repo" }
    $bundleFull = (Resolve-Path $BundleDir).Path
    $draftCreated = $false
    $draftId = $null
    $publishedConfirmed = $false

    try {
        $guard = Invoke-ReleaseGuard -Tag $Tag -RepoRoot $RepoRoot -MainRef $MainRef -ExpectedCommit $ExpectedCommit -SummaryPath '' -CheckHead $CheckHead
        $version = $guard.version

        $remoteRef = Invoke-GhApiJson -Method GET -Path "repos/$Repo/git/ref/tags/$Tag"
        if (-not $remoteRef -or -not $remoteRef.object) { throw "远端标签 $Tag ref 信息缺失。" }
        if ($remoteRef.object.type -ne 'tag') { throw "远端标签 $Tag 不是 annotated tag（远端 ref object.type=$($remoteRef.object.type)）。" }
        $remoteTagSha = ([string]$remoteRef.object.sha).ToLowerInvariant()
        if ($remoteTagSha -ne ([string]$guard.tag_object).ToLowerInvariant()) { throw "远端标签对象 $remoteTagSha 与本地已校验标签对象不一致（可能被重新打标）。" }
        $remoteTagObj = Invoke-GhApiJson -Method GET -Path "repos/$Repo/git/tags/$remoteTagSha"
        if (-not $remoteTagObj -or -not $remoteTagObj.object) { throw '远端标签对象 peel 信息缺失。' }
        if ($remoteTagObj.object.type -ne 'commit' -or ([string]$remoteTagObj.object.sha).ToLowerInvariant() -ne $guard.commit) {
            throw "远端标签指向提交与本地已校验提交不一致：$($remoteTagObj.object.sha) 期望 $guard.commit"
        }

        $zipName = "MyLifeOS-v$version-windows-x64.zip"
        $zipPath = Join-Path $bundleFull $zipName
        $sumsPath = Join-Path $bundleFull 'SHA256SUMS.txt'
        $bundleVerify = Assert-PortableBundle -ZipPath $zipPath -Sha256SumsPath $sumsPath -ExpectedVersion $version
        $expectedAssets = @{
            $zipName = @{ size = [int64](Get-Item -LiteralPath $zipPath).Length; sha256 = $bundleVerify.sha256 }
            'SHA256SUMS.txt' = @{ size = [int64](Get-Item -LiteralPath $sumsPath).Length; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $sumsPath).Hash.ToLowerInvariant() }
        }

        # 禁止覆盖任何已存在的 Release（包括已发布或遗留草稿）；404 之外的错误直接失败关闭。
        $existing = Invoke-GhApiJson -Method GET -Path "repos/$Repo/releases/tags/$Tag" -AllowNotFound
        if ($existing) { throw "标签 $Tag 已存在 Release（id=$($existing.id), draft=$($existing.draft)），禁止覆盖。" }

        # generate-notes 为纯计算接口，不保存或创建任何 Release。
        $notes = Invoke-GhApiJsonBody -Method POST -Path "repos/$Repo/releases/generate-notes" -Payload ([ordered]@{ tag_name = $Tag; target_commitish = $guard.commit })
        if (-not $notes -or -not $notes.body -or -not $notes.body.Trim()) { throw '自动说明生成结果为空，拒绝创建 Release。' }
        $bodyText = "MyLifeOS Windows x64 便携包：解压 ``MyLifeOS-v$version-windows-x64.zip`` 后直接运行 ``MyLifeOS.exe``。下载后可用 ``SHA256SUMS.txt`` 核对 ZIP 的 SHA-256；第三方许可见包内 ``THIRD_PARTY_NOTICES.md`` 与 ``licenses/``。`n`n---`n`n" + $notes.body.Trim()

        $draftPayload = [ordered]@{
            tag_name = $Tag
            target_commitish = $guard.commit
            name = "MyLifeOS $Tag"
            body = $bodyText
            draft = $true
            prerelease = $false
        }
        $draft = Invoke-GhApiJsonBody -Method POST -Path "repos/$Repo/releases" -Payload $draftPayload
        if (-not $draft -or -not $draft.id) { throw '创建草稿 Release 响应缺少 id。' }
        $draftCreated = $true
        $draftId = $draft.id
        if ($draft.draft -ne $true) { throw "创建响应 draft 标志异常（draft=$($draft.draft)），拒绝继续上传或发布。" }
        Write-Host "已创建私有草稿 Release id=$draftId，开始上传已验证产物（不使用 --clobber）。"

        Invoke-ReleaseAssetUpload -Repo $Repo -Tag $Tag -Files @($zipPath, $sumsPath)

        $cur = Invoke-GhApiJson -Method GET -Path "repos/$Repo/releases/$draftId"
        if (-not $cur -or $cur.draft -ne $true -or $cur.tag_name -cne $Tag -or -not $cur.body -or -not $cur.body.Trim()) {
            throw '发布前回读草稿状态、标签或说明校验失败，保持草稿不公开。'
        }
        $assets = @($cur.assets)
        Assert-ExactStringSet @($assets | ForEach-Object { [string]$_.name }) @($zipName, 'SHA256SUMS.txt') '草稿资产清单'
        foreach ($a in $assets) {
            $exp = $expectedAssets[[string]$a.name]
            if ($a.state -cne 'uploaded' -or [int64]$a.size -ne $exp.size -or -not $a.digest -or ([string]$a.digest).ToLowerInvariant() -ne ('sha256:' + $exp.sha256)) {
                throw "草稿资产状态/大小/SHA-256 digest 校验未通过：$($a.name)（保持草稿不公开）"
            }
        }

        # 仅在全部只读校验通过后取消草稿发布；绝不覆盖或删除任何 Release。
        $pub = Invoke-GhApiJsonBody -Method PATCH -Path "repos/$Repo/releases/$draftId" -Payload ([ordered]@{ draft = $false; prerelease = $false })
        if (-not $pub -or $pub.draft -ne $false) { throw '发布 PATCH 响应 draft 标志不是 false。' }
        $final = Invoke-GhApiJson -Method GET -Path "repos/$Repo/releases/$draftId"
        if (-not $final -or $final.draft -ne $false) { throw '发布后回读 draft 标志仍不是 false，需人工检查。' }
        $publishedConfirmed = $true

        Write-Host "发布完成：$($final.html_url)"
        return [ordered]@{ ok = $true; tag = $Tag; version = $version; release_id = $draftId; url = $final.html_url; zip = $zipName; zip_sha256 = $bundleVerify.sha256 }
    } catch {
        $reason = $_.Exception.Message
        if ($publishedConfirmed) {
            throw "发布已确认完成（Release id=$draftId 已公开），但后续结果输出异常：$reason"
        } elseif ($draftCreated) {
            throw "发布中止：草稿 Release（id=$draftId）保持未公开（draft）状态，未公开残缺版本；请检查后手工清理草稿，脚本不自动删除或覆盖。原因：$reason"
        }
        throw "发布中止（未创建新 Release）：$reason"
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        $p = $script:PublishCli
        $effectiveTag = if ($p.Tag) { $p.Tag } else { $env:GITHUB_REF_NAME }
        $effectiveRepo = if ($p.Repo) { $p.Repo } else { $env:GITHUB_REPOSITORY }
        $root = if ($p.RepoRoot) { $p.RepoRoot } else { Join-Path $PSScriptRoot '..' }
        Invoke-MylifeosReleasePublish -Tag $effectiveTag -Repo $effectiveRepo -BundleDir $p.BundleDir -RepoRoot $root -MainRef $p.MainRef -ExpectedCommit $p.ExpectedCommit -CheckHead $p.CheckHead | Out-Null
        exit 0
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
}
