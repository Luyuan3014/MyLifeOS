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

function Invoke-GhApiJson([string]$Method, [string]$Path, [string]$InputFile = '', [switch]$AllowNotFound, [string]$ContentType = '', [string[]]$QueryFields = @()) {
    $argsList = @('api', '--method', $Method, $Path)
    if ($ContentType) { $argsList += @('-H', "Content-Type: $ContentType") }
    foreach ($qf in $QueryFields) { $argsList += @('-f', $qf) }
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

function Assert-ValidUploadUrl([string]$UploadUrl, [string]$Repo, [string]$ReleaseId) {
    if (-not $Repo -or $Repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw "Repo 格式非法：$Repo" }
    if (-not $ReleaseId -or $ReleaseId -notmatch '^[0-9]+$') { throw "ReleaseId 必须是数字 ID：$ReleaseId" }
    if (-not $UploadUrl -or $UploadUrl -match '[\s\x00-\x1f]') { throw "upload_url 为空或含空白/控制字符，拒绝上传。" }

    $base = $UploadUrl
    if ($base.EndsWith('{?name,label}', [StringComparison]::Ordinal)) {
        $base = $base.Substring(0, $base.Length - '{?name,label}'.Length)
    } elseif ($base.Contains('{') -or $base.Contains('}')) {
        throw "upload_url 含非预期 URI 模板，拒绝携带凭据访问：$UploadUrl"
    }
    $expectedBase = 'https://uploads.github.com' + '/repos/' + $Repo + '/releases/' + $ReleaseId + '/assets'
    if (-not ($base -ieq $expectedBase)) {
        throw "upload_url 与当前仓库 $Repo 及草稿 ID $ReleaseId 的精确上传地址不符（仅允许 https uploads.github.com 标准路径）：$UploadUrl"
    }
    $uri = $null
    if (-not [Uri]::TryCreate($base, [UriKind]::Absolute, [ref]$uri)) { throw "upload_url 不是合法绝对 URL，拒绝上传：$UploadUrl" }
    if ($uri.Scheme -cne 'https' -or -not ($uri.Host -ieq 'uploads.github.com') -or -not $uri.IsDefaultPort -or $uri.Port -ne 443 -or $uri.UserInfo -or $uri.Query -or $uri.Fragment) {
        throw "upload_url 协议/主机/端口/凭据段复核失败，拒绝访问：$UploadUrl"
    }
    return $expectedBase
}

function Invoke-ReleaseAssetUpload([string]$UploadUrl, [string]$ReleaseId, [string[]]$Files, [string]$Repo) {
    # 先一次性校验 upload_url 的协议、主机、仓库与草稿 ID，全部通过后才允许调用携带凭据的 gh 客户端。
    $cleanBase = Assert-ValidUploadUrl -UploadUrl $UploadUrl -Repo $Repo -ReleaseId $ReleaseId
    foreach ($f in $Files) {
        if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "缺少待上传资产：$f" }
        $name = Split-Path -Leaf $f
        $ct = if ($name.EndsWith('.zip', [StringComparison]::OrdinalIgnoreCase)) { 'application/zip' } else { 'application/octet-stream' }
        $target = $cleanBase + '?name=' + [Uri]::EscapeDataString($name)
        # 凭据通过 GH_TOKEN 环境变量交给 gh transport（uploads.github.com 归一化为 github.com 后取 GH_TOKEN，跨主机重定向不附令牌），令牌不进命令行参数；POST 同名冲突由服务端 422 拒绝。
        $asset = Invoke-GhApiJson -Method POST -Path $target -InputFile $f -ContentType $ct
        if (-not $asset -or -not $asset.id) { throw "上传资产响应缺少 id：$name" }
    }
}

function Assert-NoExistingReleaseForTag([string]$Repo, [string]$Tag) {
    # 官方 REST GET /releases/tags/{tag} 只返回已发布版本；草稿必须由列表接口（有 push/write 权限时包含草稿）检出。
    $published = Invoke-GhApiJson -Method GET -Path "repos/$Repo/releases/tags/$Tag" -AllowNotFound
    if ($published) { throw "标签 $Tag 已存在 Release（id=$($published.id), draft=$($published.draft)），禁止覆盖。" }
    $page = 1
    while ($true) {
        $batch = @(Invoke-GhApiJson -Method GET -Path "repos/$Repo/releases" -QueryFields @('per_page=100', "page=$page") | Where-Object { $null -ne $_ })
        $hit = @($batch | Where-Object { [string]$_.tag_name -ceq $Tag }) | Select-Object -First 1
        if ($hit) { throw "标签 $Tag 已存在 Release（id=$($hit.id), draft=$($hit.draft)，列表检出含草稿），禁止覆盖或复用。" }
        if ($batch.Count -lt 100) { break }
        $page++
        if ($page -gt 100) { throw 'Release 列表分页超过 10000 条仍未结束，拒绝在未排除同名草稿时发布。' }
    }
}

function Invoke-MylifeosReleasePublish([string]$Tag, [string]$Repo, [string]$BundleDir, [string]$RepoRoot, [string]$MainRef = 'origin/main', [string]$ExpectedCommit = '', [bool]$CheckHead = $true) {
    if (-not $Repo -or $Repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw "Repo 参数必须是 owner/name：$Repo" }
    $bundleFull = (Resolve-Path $BundleDir).Path
    $draftId = $null
    $visibilityState = 'none'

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
        $apkName = "MyLifeOS-v$version-android.apk"
        if ($guard.apk) {
            $sums = "$($bundleVerify.sha256)  $zipName`n$($guard.apk.sha256)  $apkName`n"
            [IO.File]::WriteAllText($sumsPath, $sums, [Text.UTF8Encoding]::new($false))
        }
        $expectedAssets = @{
            $zipName = @{ size = [int64](Get-Item -LiteralPath $zipPath).Length; sha256 = $bundleVerify.sha256 }
            'SHA256SUMS.txt' = @{ size = [int64](Get-Item -LiteralPath $sumsPath).Length; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $sumsPath).Hash.ToLowerInvariant() }
        }
        if ($guard.apk) { $expectedAssets[$apkName] = $guard.apk }

        # 禁止覆盖任何已存在的 Release（含按 tag 接口不可见的遗留草稿）；任何非 404 错误直接失败关闭。
        Assert-NoExistingReleaseForTag -Repo $Repo -Tag $Tag

        # generate-notes 为纯计算接口，不保存或创建任何 Release。
        $notes = Invoke-GhApiJsonBody -Method POST -Path "repos/$Repo/releases/generate-notes" -Payload ([ordered]@{ tag_name = $Tag; target_commitish = $guard.commit })
        if (-not $notes -or -not $notes.body -or -not $notes.body.Trim()) { throw '自动说明生成结果为空，拒绝创建 Release。' }
        $bodyText = "**Windows 10/11 x64**　完整解压 ``$zipName`` 后运行 ``MyLifeOS.exe``。需 WebView2 Runtime。第三方许可见包内 ``THIRD_PARTY_NOTICES.md`` 与 ``licenses/``。`n`n"
        if ($guard.apk) {
            $bodyText += "**Android 9 及以上**　安装正式签名的 ``$apkName``，通过系统选择器打开本机档案目录。若已安装调试版，请先备份档案并卸载调试版，卸载会清除应用设置。`n`n"
            $bodyText += "两端共用第一版 Markdown 档案格式，支持手动复制整个档案目录。请先备份，避免两端同时修改同一份档案。当前没有自动同步。`n`n"
        }
        $bodyText += "下载后请用 ``SHA256SUMS.txt`` 核对安装包的 SHA-256。`n`n---`n`n" + $notes.body.Trim()

        $draftPayload = [ordered]@{
            tag_name = $Tag
            target_commitish = $guard.commit
            name = "MyLifeOS $Tag"
            body = $bodyText
            draft = $true
            prerelease = $false
        }
        $draft = Invoke-GhApiJsonBody -Method POST -Path "repos/$Repo/releases" -Payload $draftPayload
        if (-not $draft -or -not $draft.id) {
            $visibilityState = 'unknown'
            throw '创建草稿 Release 响应缺少有效 id，远端是否已建草稿未知。'
        }
        $draftId = $draft.id
        $visibilityState = if ($draft.draft -eq $true) { 'draft' } else { 'unknown' }
        if ($draft.draft -ne $true) { throw "创建响应 draft 标志异常（draft=$($draft.draft)），拒绝继续上传或发布。" }
        if (-not $draft.PSObject.Properties['upload_url'] -or -not $draft.upload_url) { throw '创建草稿响应缺少 upload_url，拒绝上传。' }
        Write-Host "已创建私有草稿 Release id=$draftId，开始按已校验 upload_url 上传已验证产物（二进制 POST，不覆盖同名资产）。"

        Invoke-ReleaseAssetUpload -UploadUrl ([string]$draft.upload_url) -ReleaseId ([string]$draftId) -Repo $Repo -Files @($zipPath, $sumsPath)

        # 签名私钥留在发布者本机，等待同一草稿收到标签绑定的 APK。
        $deadline = [DateTime]::UtcNow.AddMinutes(10)
        do {
            $cur = Invoke-GhApiJson -Method GET -Path "repos/$Repo/releases/$draftId"
            if (-not $guard.apk -or $cur.draft -ne $true -or $cur.tag_name -cne $Tag) { break }
            if (@($cur.assets | Where-Object { $_.name -ceq $apkName -and $_.state -eq 'uploaded' }).Count) { break }
            if ([DateTime]::UtcNow -ge $deadline) { throw "等待本地签名的 $apkName 上传超时。" }
            Start-Sleep -Seconds 10
        } while ($true)
        $visibilityState = if ($cur -and $cur.draft -eq $true) { 'draft' } else { 'unknown' }
        if (-not $cur -or $cur.draft -ne $true -or $cur.tag_name -cne $Tag -or -not $cur.body -or -not $cur.body.Trim()) {
            throw '发布前回读草稿状态、标签或说明校验失败。'
        }
        $assets = @($cur.assets)
        Assert-ExactStringSet @($assets | ForEach-Object { [string]$_.name }) @($expectedAssets.Keys) '草稿资产清单'
        foreach ($a in $assets) {
            $exp = $expectedAssets[[string]$a.name]
            if ($a.state -cne 'uploaded' -or [int64]$a.size -ne $exp.size -or -not $a.digest -or ([string]$a.digest).ToLowerInvariant() -ne ('sha256:' + $exp.sha256)) {
                throw "草稿资产状态/大小/SHA-256 digest 校验未通过：$($a.name)"
            }
        }

        # 仅在全部只读校验通过后发出取消草稿 PATCH；一旦发出，请求异常或回读失败都可能发生在服务端已发布之后。
        $visibilityState = 'unknown'
        $pub = Invoke-GhApiJsonBody -Method PATCH -Path "repos/$Repo/releases/$draftId" -Payload ([ordered]@{ draft = $false; prerelease = $false })
        if ($pub -and $pub.draft -eq $true) { $visibilityState = 'draft' }
        if (-not $pub -or $pub.draft -ne $false) { throw '发布 PATCH 响应未确认 draft=false，公开状态需人工核实。' }
        try {
            $final = Invoke-GhApiJson -Method GET -Path "repos/$Repo/releases/$draftId"
        } catch {
            throw "发布 PATCH 已返回 draft=false，但最终回读失败（公开状态未知）：$($_.Exception.Message)"
        }
        if ($final -and $final.draft -eq $true) {
            $visibilityState = 'draft'
            throw '发布后回读仍显示 draft=true（已确认仍为草稿），需人工检查。'
        }
        if (-not $final -or $final.draft -ne $false) { throw '发布后回读响应异常，公开状态需人工核实。' }
        $visibilityState = 'published'

        Write-Host "发布完成：$($final.html_url)"
        return [ordered]@{ ok = $true; tag = $Tag; version = $version; release_id = $draftId; url = $final.html_url; zip = $zipName; zip_sha256 = $bundleVerify.sha256 }
    } catch {
        $reason = $_.Exception.Message
        switch ($visibilityState) {
            'published' { throw "发布已确认完成（Release id=$draftId 已公开），但后续结果输出异常：$reason" }
            'draft' { throw "发布中止：草稿 Release（id=$draftId）保持未公开（已确认 draft=true）；请检查后手工清理草稿，脚本不自动删除或覆盖。原因：$reason" }
            'unknown' { throw "发布中止且公开状态未知（Release id=$draftId 可能已公开也可能仍为草稿；切勿假定未公开，请立即执行 gh release view $Tag 或查询 API 核实后再处理）：$reason" }
            default { throw "发布中止（未创建新 Release）：$reason" }
        }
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
