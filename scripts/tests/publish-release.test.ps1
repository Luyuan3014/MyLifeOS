$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$savedGhEnv = @{}
foreach ($envKey in 'GITHUB_ACTIONS', 'GITHUB_REF', 'GITHUB_REF_NAME', 'GITHUB_SHA') {
    $savedGhEnv[$envKey] = [Environment]::GetEnvironmentVariable($envKey)
    [Environment]::SetEnvironmentVariable($envKey, $null)
}

$TestRepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $TestRepoRoot 'scripts\publish-release.ps1')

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

$work = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-pub-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $work -Force | Out-Null

function Assert-InPubTemp([string]$Dir) {
    $full = [IO.Path]::GetFullPath($Dir)
    if (-not $full.StartsWith($work + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "拒绝在临时目录外运行测试 git：$full" }
    return $full
}

function Invoke-PubGit([string]$Dir, [string[]]$GitArgs) {
    $safe = Assert-InPubTemp $Dir
    $out = & git -C $safe @GitArgs 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "测试 git 失败：$out" }
    return $out.Trim()
}

$script:MockRelease = $null
$script:MockInitialExisting = $null
$script:MockExistingError = ''
$script:MockAssets = @{}
$script:MockFailMode = ''
$script:MockEvents = [System.Collections.Generic.List[string]]::new()
$script:MockPatchCalls = 0
$script:MockUploadedFiles = [System.Collections.Generic.List[string]]::new()
$script:MockTagObjSha = ''
$script:MockPeeledCommit = ''
$script:MockRemoteRefType = 'tag'
$script:MockListError = ''
$script:MockSyntheticPage1 = $false
$script:MockSyntheticPage2 = $false
$script:MockAssetUploadPaths = [System.Collections.Generic.List[string]]::new()
$script:MockAssetArgsClean = $true

function Reset-PublishMock {
    $script:MockRelease = $null
    $script:MockInitialExisting = $null
    $script:MockExistingError = ''
    $script:MockAssets = @{}
    $script:MockFailMode = ''
    $script:MockEvents = [System.Collections.Generic.List[string]]::new()
    $script:MockPatchCalls = 0
    $script:MockUploadedFiles = [System.Collections.Generic.List[string]]::new()
    $script:MockRemoteRefType = 'tag'
    $script:MockListError = ''
    $script:MockSyntheticPage1 = $false
    $script:MockSyntheticPage2 = $false
    $script:MockAssetUploadPaths = [System.Collections.Generic.List[string]]::new()
    $script:MockAssetArgsClean = $true
}

function Respond-MockJson($Obj) {
    return [pscustomobject]@{ ExitCode = 0; Output = (ConvertTo-Json -InputObject $Obj -Depth 20 -Compress) }
}

function Get-MockReleaseView {
    if ($null -eq $script:MockRelease) { return $null }
    $assets = @($script:MockAssets.Values | ForEach-Object { [ordered]@{ name = $_.name; size = $_.size; digest = $_.digest; state = $_.state } })
    return [ordered]@{
        id = $script:MockRelease.id
        tag_name = $script:MockRelease.tag_name
        name = $script:MockRelease.name
        body = $script:MockRelease.body
        draft = [bool]$script:MockRelease.draft
        upload_url = $script:MockRelease.upload_url
        prerelease = $false
        html_url = $script:MockRelease.html_url
        assets = $assets
    }
}

$script:MockGhTotalCalls = 0
function Invoke-GhCli([string[]]$Arguments) {
    if ($Arguments[0] -ne 'api') { throw "Mock 禁止非 api 的 gh 调用：$($Arguments -join ' ')" }
    $script:MockGhTotalCalls++
    $mIdx = [Array]::IndexOf($Arguments, '--method')
    $method = $Arguments[$mIdx + 1]
    $path = $Arguments[$mIdx + 2]

    if ($path.Contains('://')) {
        if ($env:GH_TOKEN -and ($Arguments -join ' ').IndexOf($env:GH_TOKEN, [StringComparison]::Ordinal) -ge 0) { $script:MockAssetArgsClean = $false }
        $uAbs = [Uri]$path
        $expPrefix = '/repos/octo/test/releases/4242/assets'
        if ($method -ne 'POST' -or $uAbs.Scheme -ne 'https' -or $uAbs.Host -ne 'uploads.github.com' -or -not ($uAbs.AbsolutePath -ieq $expPrefix) -or -not $uAbs.Query.StartsWith('?name=')) {
            return [pscustomobject]@{ ExitCode = 1; Output = 'mock rejected absolute upload URL' }
        }
        $script:MockAssetUploadPaths.Add($path)
        if ($Arguments -contains '--clobber' -or $Arguments -notcontains '-H') { $script:MockAssetArgsClean = $false }
        $inIdxAbs = [Array]::IndexOf($Arguments, '--input')
        if ($inIdxAbs -lt 0) { return [pscustomobject]@{ ExitCode = 1; Output = 'missing --input binary file' } }
        $upAbs = $Arguments[$inIdxAbs + 1]
        $nm = [Uri]::UnescapeDataString($uAbs.Query.Substring(6))
        return (Respond-MockJson ([ordered]@{ id = 9876; name = $nm; size = (Get-Item -LiteralPath $upAbs).Length; state = 'uploaded' }))
    }
    if ($method -eq 'GET') {
        if ($path.StartsWith('repos/octo/test/releases/tags/')) {
            $script:MockEvents.Add('get-existing')
            if ($script:MockExistingError -eq '403') { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Forbidden (HTTP 403)' } }
            # 官方 REST 按 tag 查询只返回已发布版本，默认不返回草稿
            $pool = if ($script:MockRelease) { @(Get-MockReleaseView) } elseif ($script:MockInitialExisting) { @($script:MockInitialExisting) } else { @() }
            $found = @($pool | Where-Object { $_ -and $_.draft -eq $false }) | Select-Object -First 1
            if ($found) { return (Respond-MockJson $found) }
            return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Not Found (HTTP 404)' }
        }
        if ($path -eq 'repos/octo/test/releases') {
            $page = 1
            for ($k = 0; $k -lt $Arguments.Count - 1; $k++) {
                if ($Arguments[$k] -eq '-f' -and $Arguments[$k + 1] -like 'page=*') { $page = [int]$Arguments[$k + 1].Substring(5) }
            }
            $script:MockEvents.Add('list-existing')
            if ($script:MockListError) { return [pscustomobject]@{ ExitCode = 1; Output = "gh: List Error (HTTP $($script:MockListError))" } }
            if ($script:MockSyntheticPage1 -and $page -eq 1) {
                $items = @(1..100 | ForEach-Object { [pscustomobject]@{ id = (1000 + $_); tag_name = "v8.$_.0"; draft = $true } })
            } elseif ($script:MockSyntheticPage2 -and $page -eq 2) {
                $items = @([pscustomobject]@{ id = 1999; tag_name = 'v0.2.1'; draft = $true })
            } else {
                $all = @($script:MockInitialExisting | Where-Object { $null -ne $_ })
                if ($script:MockRelease) { $all = @($all) + @((Get-MockReleaseView)) }
                $items = @($all | Select-Object -Skip (($page - 1) * 100) -First 100)
            }
            $jsonItems = @($items | ForEach-Object { $_ | ConvertTo-Json -Depth 20 -Compress })
            return [pscustomobject]@{ ExitCode = 0; Output = ('[' + ($jsonItems -join ',') + ']') }
        }
        if ($path.StartsWith('repos/octo/test/git/ref/tags/')) {
            if ($script:MockFailMode -eq 'remote-ref-missing') { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Not Found (HTTP 404)' } }
            return (Respond-MockJson ([ordered]@{ object = [ordered]@{ sha = $script:MockTagObjSha; type = $script:MockRemoteRefType } }))
        }
        if ($path.StartsWith('repos/octo/test/git/tags/')) {
            return (Respond-MockJson ([ordered]@{ sha = $script:MockTagObjSha; object = [ordered]@{ sha = $script:MockPeeledCommit; type = 'commit' } }))
        }
        if ($path -match '^repos/octo/test/releases/(\d+)$') {
            if (-not $script:MockRelease) { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Not Found (HTTP 404)' } }
            if (($script:MockFailMode -eq 'get-draft-500' -and $script:MockPatchCalls -eq 0) -or ($script:MockFailMode -eq 'get-after-patch-500' -and $script:MockPatchCalls -gt 0)) {
                return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Internal Server Error (HTTP 500)' }
            }
            $script:MockEvents.Add($(if ($script:MockRelease.draft) { 'get-draft' } else { 'get-final' }))
            $view = Get-MockReleaseView
            if ($script:MockFailMode -eq 'final-get-draft-true' -and $script:MockPatchCalls -gt 0) { $view.draft = $true }
            return (Respond-MockJson $view)
        }
        throw "Mock 未覆盖的 GET：$path"
    }

    $inIdx = [Array]::IndexOf($Arguments, '--input')
    $bodyObj = if ($inIdx -ge 0 -and $path -notmatch '/assets') { [IO.File]::ReadAllText($Arguments[$inIdx + 1]) | ConvertFrom-Json } else { $null }

    if ($path.Contains('/assets')) { throw "mock 拒绝非绝对资产路径调用：$path" }

    if ($method -eq 'POST' -and $path -eq 'repos/octo/test/releases/generate-notes') {
        $script:MockEvents.Add('gen-notes')
        $noteBody = if ($script:MockFailMode -eq 'notes-empty') { '' } else { "## What's Changed`n* auto note entry from GitHub" }
        return (Respond-MockJson ([ordered]@{ name = 'auto title'; body = $noteBody }))
    }
    if ($method -eq 'POST' -and $path -eq 'repos/octo/test/releases') {
        $script:MockEvents.Add('create-draft')
        $isDraft = if ($script:MockFailMode -eq 'draft-flag-false') { $false } else { [bool]$bodyObj.draft }
        $script:MockRelease = @{
            id = 4242
            tag_name = $bodyObj.tag_name
            name = $bodyObj.name
            body = $bodyObj.body
            draft = $isDraft
            upload_url = ('https://uploads.github.com' + '/repos/octo/test/releases/4242/assets{?name,label}')
            html_url = 'https://github.invalid/octo/test/releases/tag/v0.2.1'
        }
        return (Respond-MockJson (Get-MockReleaseView))
    }
    if ($method -eq 'PATCH' -and $path -match '^repos/octo/test/releases/(\d+)$') {
        $script:MockEvents.Add('patch-publish')
        $script:MockPatchCalls++
        if ($script:MockFailMode -eq 'patch-500-applied') {
            $script:MockRelease.draft = $false
            return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Server Error after apply (HTTP 500)' }
        }
        if ($script:MockFailMode -eq 'patch-500-not-applied') { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Server Error (HTTP 500)' } }
        $script:MockRelease.draft = [bool]$bodyObj.draft
        return (Respond-MockJson (Get-MockReleaseView))
    }
    throw "Mock 禁止的写请求（含 DELETE 或非预期端点）：$method $path"
}

$script:RealAssetUploadFn = ${function:Invoke-ReleaseAssetUpload}
function Invoke-ReleaseAssetUpload([string]$UploadUrl, [string]$ReleaseId, [string[]]$Files, [string]$Repo) {
    [void](Assert-ValidUploadUrl -UploadUrl $UploadUrl -Repo $Repo -ReleaseId $ReleaseId)
    if ($ReleaseId -ne '4242') { throw "上传必须针对已创建草稿 ID（4242），实际收到：$ReleaseId" }
    $script:MockEvents.Add('upload')
    if ($script:MockFailMode -eq 'upload-partial-fail') {
        $first = $Files[0]
        $script:MockAssets[(Split-Path -Leaf $first)] = @{
            name = (Split-Path -Leaf $first); size = (Get-Item -LiteralPath $first).Length
            digest = 'sha256:' + (Get-FileHash -Algorithm SHA256 -LiteralPath $first).Hash.ToLowerInvariant(); state = 'uploaded'
        }
        throw 'simulated partial upload failure on second asset'
    }
    foreach ($f in $Files) {
        $script:MockUploadedFiles.Add((Split-Path -Leaf $f))
        $script:MockAssets[(Split-Path -Leaf $f)] = @{
            name = (Split-Path -Leaf $f)
            size = [int64](Get-Item -LiteralPath $f).Length
            digest = 'sha256:' + (Get-FileHash -Algorithm SHA256 -LiteralPath $f).Hash.ToLowerInvariant()
            state = 'uploaded'
        }
    }
    $zipKey = 'MyLifeOS-v0.2.1-windows-x64.zip'
    if ($script:MockFailMode -eq 'asset-digest-bad') { $script:MockAssets[$zipKey].digest = 'sha256:' + ('0' * 64) }
    if ($script:MockFailMode -eq 'asset-size-bad') { $script:MockAssets[$zipKey].size = [int64]$script:MockAssets[$zipKey].size + 1 }
    if ($script:MockFailMode -eq 'asset-state-starter') { $script:MockAssets[$zipKey].state = 'starter' }
}

try {
    $gr = Join-Path $work 'repo'
    foreach ($rel in 'package.blood', 'native\package.blood', 'dll\package.blood', 'ui\package.json', 'ui\package-lock.json', 'THIRD_PARTY_NOTICES.md') {
        $dst = Join-Path $gr $rel
        New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $TestRepoRoot $rel) -Destination $dst -Force
    }
    # 复制件由本测试固定到使用的 0.2.1，避免跟随仓库当前产品版本漂移
    Invoke-VersionSync -RootDir $gr -Version '0.2.1' -Check $false | Out-Null
    [void](Invoke-PubGit $gr @('init', '-q'))
    [void](Invoke-PubGit $gr @('config', 'user.name', 'PubFixture'))
    [void](Invoke-PubGit $gr @('config', 'user.email', 'pub@example.invalid'))
    [void](Invoke-PubGit $gr @('add', '.'))
    [void](Invoke-PubGit $gr @('commit', '-qm', 'A'))
    [void](Invoke-PubGit $gr @('branch', '-M', 'main'))
    $A = Invoke-PubGit $gr @('rev-parse', 'HEAD')
    [void](Invoke-PubGit $gr @('update-ref', 'refs/remotes/origin/main', $A))
    [void](Invoke-PubGit $gr @('tag', '-a', 'v0.2.1', '-m', 'MyLifeOS 0.2.1', $A))
    [void](Invoke-PubGit $gr @('tag', '-a', 'v0.2.8', '-m', 'wrong version', $A))
    [void](Invoke-PubGit $gr @('checkout', '-q', '--detach', $A))
    $tagObjSha = Invoke-PubGit $gr @('rev-parse', 'refs/tags/v0.2.1')

    $fxDist = Join-Path $work 'fx-dist'
    New-Item -ItemType Directory -Path (Join-Path $fxDist 'ui\dist') -Force | Out-Null
    $fileMap = [ordered]@{
        'MyLifeOS.exe' = 'MZ fake exe'
        'webview_core.dll' = 'fake dll'
        '档案格式.md' = '虚构说明'
        'ui/dist/app.js' = 'console.log(1)'
        'ui/dist/index.html' = '<html></html>'
        'ui/dist/style.css' = 'body{}'
    }
    foreach ($k in $fileMap.Keys) { [IO.File]::WriteAllText((Join-Path $fxDist $k.Replace('/', '\')), $fileMap[$k], [Text.UTF8Encoding]::new($false)) }
    $mEntries = foreach ($k in $fileMap.Keys) {
        $fp = Join-Path $fxDist $k.Replace('/', '\')
        [ordered]@{ path = $k; size = (Get-Item $fp).Length; sha256 = (Get-FileHash -Algorithm SHA256 $fp).Hash.ToLowerInvariant() }
    }
    [IO.File]::WriteAllText((Join-Path $fxDist 'manifest.json'), ([ordered]@{ product = 'MyLifeOS'; version = '0.2.1'; files = @($mEntries) } | ConvertTo-Json -Depth 6) + "`n", [Text.UTF8Encoding]::new($false))
    $licFix = Join-Path $work 'lic'
    New-Item -ItemType Directory -Path $licFix -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $licFix 'a-LICENSE.txt'), 'MIT fixture', [Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $licFix 'b-OFL.txt'), 'OFL fixture', [Text.UTF8Encoding]::new($false))
    $bundleOk = Join-Path $work 'bundle-ok'
    [void](Invoke-PortablePack -Root $gr -DistDir $fxDist -OutDir $bundleOk -Version '0.2.1' -LicenseDir $licFix)

    function Invoke-PublishWithMock {
        Invoke-MylifeosReleasePublish -Tag 'v0.2.1' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead $true
    }

    # 真实 Invoke-ReleaseAssetUpload 必须调用已校验的绝对上传 URL，凭据仅在环境变量
    Reset-PublishMock
    $validUp = 'https://uploads.github.com' + '/repos/octo/test/releases/4242/assets' + '{?name,label}'
    $cleanBase = 'https://uploads.github.com' + '/repos/octo/test/releases/4242/assets'
    $savedGhTok = $env:GH_TOKEN
    try {
        $env:GH_TOKEN = 'dummy-cred-value-xyz'
        Assert-True ((Assert-ValidUploadUrl -UploadUrl $validUp -Repo 'octo/test' -ReleaseId '4242') -ceq $cleanBase) '模板移除后的基址不正确'
        & $script:RealAssetUploadFn -UploadUrl $validUp -Repo 'octo/test' -ReleaseId '4242' -Files @((Join-Path $bundleOk 'MyLifeOS-v0.2.1-windows-x64.zip'), (Join-Path $bundleOk 'SHA256SUMS.txt'))
        Assert-True ($script:MockAssetUploadPaths.Count -eq 2 -and $script:MockAssetUploadPaths[0] -eq ($cleanBase + '?name=MyLifeOS-v0.2.1-windows-x64.zip') -and $script:MockAssetUploadPaths[1] -eq ($cleanBase + '?name=SHA256SUMS.txt')) "上传绝对 URL 不符：$($script:MockAssetUploadPaths -join ',')"
        Assert-True ($script:MockAssetArgsClean) '上传参数含凭据值或缺少 -H/二进制 --input'
        $spFile = Join-Path $work 'part one#two.zip'
        [IO.File]::WriteAllText($spFile, 'bytes')
        $beforeSp = $script:MockAssetUploadPaths.Count
        & $script:RealAssetUploadFn -UploadUrl $validUp -Repo 'octo/test' -ReleaseId '4242' -Files @($spFile)
        Assert-True ($script:MockAssetUploadPaths[$beforeSp] -eq ($cleanBase + '?name=part%20one%23two.zip')) '文件名未按 URL 转义'
    } finally {
        if ($null -eq $savedGhTok) { Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue } else { $env:GH_TOKEN = $savedGhTok }
    }

    $badUps = @(
        $cleanBase.Replace('https', 'http'),
        $validUp.Replace('uploads.github.com', 'uploads.github.com.evil.test'),
        $validUp.Replace('uploads.github.com', 'api.github.com'),
        $validUp.Replace('uploads.github.com', 'user:pass@uploads.github.com'),
        $validUp.Replace('uploads.github.com', 'uploads.github.com:8443'),
        $validUp.Replace('4242', '9999'),
        $validUp.Replace('octo/test', 'other/repo'),
        ($cleanBase + '?extra=1'),
        ($cleanBase + '/%2e%2e/assets'),
        ('repos/octo/test/releases/4242/assets' + '{?name,label}'),
        ('https://uploads.github.com' + '/repos/octo/test/releases/4242/assets{?evil}')
    )
    foreach ($badU in $badUps) {
        Assert-Throws { Assert-ValidUploadUrl -UploadUrl $badU -Repo 'octo/test' -ReleaseId '4242' } 'upload_url' "非法 upload_url 校验：$badU"
        Reset-PublishMock
        $beforeBad = $script:MockGhTotalCalls
        Assert-Throws { & $script:RealAssetUploadFn -UploadUrl $badU -Repo 'octo/test' -ReleaseId '4242' -Files @($spFile) } 'upload_url' "上传函数必须先拒绝非法 URL：$badU"
        Assert-True ($script:MockGhTotalCalls -eq $beforeBad) '非法 upload_url 必须在调用任何 gh 接口前拒绝，令牌绝不外发'
    }

    Reset-PublishMock
    $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
    $okRes = Invoke-PublishWithMock
    Assert-True ($okRes.ok -and $okRes.version -eq '0.2.1') '正路径返回 ok'
    $expectedZipSha = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $bundleOk 'MyLifeOS-v0.2.1-windows-x64.zip')).Hash.ToLowerInvariant()
    Assert-True ($okRes.zip_sha256 -eq $expectedZipSha) '返回结果中的 zip_sha256 必须等于已验证包哈希'
    $ev = $script:MockEvents
    $orderIdx = @($ev.IndexOf('get-existing'), $ev.IndexOf('list-existing'), $ev.IndexOf('gen-notes'), $ev.IndexOf('create-draft'), $ev.IndexOf('upload'), $ev.IndexOf('patch-publish'), $ev.LastIndexOf('get-final'))
    Assert-True (@($orderIdx | Where-Object { $_ -lt 0 }).Count -eq 0) "关键事件缺失：$($ev -join ',')"
    for ($i = 1; $i -lt $orderIdx.Count; $i++) { Assert-True ($orderIdx[$i] -gt $orderIdx[$i - 1]) "事件顺序错误：$($ev -join ' -> ')" }
    Assert-True ($script:MockRelease.draft -eq $false -and $script:MockPatchCalls -eq 1) '正路径只发布一次'
    Assert-True ($script:MockRelease.body -match 'auto note entry from GitHub' -and $script:MockRelease.name -eq 'MyLifeOS v0.2.1') '自动说明写入 release body'
    Assert-True ($script:MockUploadedFiles.Count -eq 2) '上传恰好 zip 与 sums 两个文件'

    foreach ($existingKind in 'published', 'draft', 'forbidden', 'forbidden-list') {
        Reset-PublishMock
        $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
        if ($existingKind -eq 'forbidden') { $script:MockExistingError = '403' }
        elseif ($existingKind -eq 'forbidden-list') { $script:MockListError = '403' }
        else { $script:MockInitialExisting = [pscustomobject]@{ id = 900; tag_name = 'v0.2.1'; draft = ($existingKind -eq 'draft') } }
        $pattern = if ($existingKind -like 'forbidden*') { 'HTTP 403' } else { '禁止覆盖' }
        Assert-Throws { Invoke-PublishWithMock | Out-Null } $pattern "已有 Release 场景 $existingKind"
        if ($existingKind -eq 'draft') {
            Assert-True ($script:MockEvents.Contains('get-existing') -and $script:MockEvents.Contains('list-existing')) '草稿对按 tag 查询 404 时必须由列表查询兜底检出'
        }
        foreach ($forbiddenEvent in 'gen-notes', 'create-draft', 'upload', 'patch-publish') {
            Assert-True (-not $script:MockEvents.Contains($forbiddenEvent)) "场景 $existingKind 不得发生 $forbiddenEvent"
        }
        Assert-True ($script:MockPatchCalls -eq 0) "场景 $existingKind 不得 PATCH"
    }

    # 分页第 2 页上的同名草稿也必须被检出并拒绝
    Reset-PublishMock
    $script:MockSyntheticPage1 = $true; $script:MockSyntheticPage2 = $true
    Assert-Throws { Assert-NoExistingReleaseForTag -Repo 'octo/test' -Tag 'v0.2.1' } '禁止覆盖' '分页第 2 页同名草稿拒绝覆盖'
    Assert-True ($script:MockEvents.Contains('list-existing')) '分页检查必须访问列表接口'
    Reset-PublishMock

    $tamperBundle = Join-Path $work 'bundle-tamper'
    New-Item -ItemType Directory -Path $tamperBundle -Force | Out-Null
    Copy-Item (Join-Path $bundleOk 'SHA256SUMS.txt') -Destination (Join-Path $tamperBundle 'SHA256SUMS.txt')
    $badZip = Join-Path $tamperBundle 'MyLifeOS-v0.2.1-windows-x64.zip'
    Copy-Item (Join-Path $bundleOk 'MyLifeOS-v0.2.1-windows-x64.zip') -Destination $badZip
    [IO.File]::AppendAllText($badZip, 'corrupt')
    Reset-PublishMock
    $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
    Assert-Throws { Invoke-MylifeosReleasePublish -Tag 'v0.2.1' -Repo 'octo/test' -BundleDir $tamperBundle -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead $true } 'SHA-256' '损坏产物拒绝'
    Assert-True (-not $script:MockEvents.Contains('create-draft') -and -not $script:MockEvents.Contains('upload')) '产物损坏不得创建草稿或上传'

    Reset-PublishMock
    $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
    Assert-Throws { Invoke-MylifeosReleasePublish -Tag 'v0.2.8' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead $true } '不一致' '标签与产品版本不符'
    Assert-True (-not $script:MockEvents.Contains('create-draft')) '版本不符不得建草稿'

    $script:MockTagObjSha = '0' * 40
    Assert-Throws { Invoke-PublishWithMock | Out-Null } '远端标签对象' '远端标签对象 sha 不符'
    Reset-PublishMock
    $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A; $script:MockRemoteRefType = 'commit'
    Assert-Throws { Invoke-PublishWithMock | Out-Null } 'annotated tag' '远端非注释标签拒绝'
    Assert-True (-not $script:MockEvents.Contains('create-draft')) '远端标签异常不得建草稿'

    # PATCH 前已确认 draft=true 的失败：文案明确保持未公开；PATCH 发出后请求或最终回读失败：文案必须是公开状态未知而非误报仍为草稿。
    $stateCases = @(
        [pscustomobject]@{ mode = 'upload-partial-fail'; want = '保持未公开'; forbid = '公开状态未知'; storeDraft = $true; patchCalls = 0 },
        [pscustomobject]@{ mode = 'asset-digest-bad'; want = '保持未公开'; forbid = '公开状态未知'; storeDraft = $true; patchCalls = 0 },
        [pscustomobject]@{ mode = 'asset-size-bad'; want = '保持未公开'; forbid = '公开状态未知'; storeDraft = $true; patchCalls = 0 },
        [pscustomobject]@{ mode = 'asset-state-starter'; want = '保持未公开'; forbid = '公开状态未知'; storeDraft = $true; patchCalls = 0 },
        [pscustomobject]@{ mode = 'get-draft-500'; want = '保持未公开'; forbid = '公开状态未知'; storeDraft = $true; patchCalls = 0 },
        [pscustomobject]@{ mode = 'get-after-patch-500'; want = '公开状态未知'; forbid = '保持未公开'; storeDraft = $false; patchCalls = 1 },
        [pscustomobject]@{ mode = 'patch-500-applied'; want = '公开状态未知'; forbid = '保持未公开'; storeDraft = $false; patchCalls = 1 },
        [pscustomobject]@{ mode = 'patch-500-not-applied'; want = '公开状态未知'; forbid = '保持未公开'; storeDraft = $true; patchCalls = 1 },
        [pscustomobject]@{ mode = 'final-get-draft-true'; want = 'draft=true'; forbid = '公开状态未知'; storeDraft = $false; patchCalls = 1 }
    )
    foreach ($case in $stateCases) {
        Reset-PublishMock
        $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
        $script:MockFailMode = $case.mode
        $caught = $false; $msg = ''
        try { Invoke-PublishWithMock | Out-Null } catch { $caught = $true; $msg = $_.Exception.Message }
        Assert-True $caught "模式 $($case.mode) 必须抛错"
        Assert-True ($msg -match $case.want -and $msg -notmatch $case.forbid) "模式 $($case.mode) 文案不符（期望匹配 $($case.want) 且不匹配 $($case.forbid)）：$msg"
        Assert-True ($null -ne $script:MockRelease -and $script:MockRelease.draft -eq $case.storeDraft) "模式 $($case.mode) mock 存储 draft 状态不符"
        Assert-True ($script:MockPatchCalls -eq $case.patchCalls) "模式 $($case.mode) PATCH 次数应为 $($case.patchCalls)，实际 $($script:MockPatchCalls)"
    }

    Reset-PublishMock
    $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A; $script:MockFailMode = 'draft-flag-false'
    Assert-Throws { Invoke-PublishWithMock | Out-Null } $null '创建返回非草稿标志拒绝'
    Assert-True (-not $script:MockEvents.Contains('upload') -and $script:MockPatchCalls -eq 0) '创建返回非草稿时禁止上传或发布 PATCH'

    Reset-PublishMock
    $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A; $script:MockFailMode = 'notes-empty'
    Assert-Throws { Invoke-PublishWithMock | Out-Null } '自动说明' '空自动说明拒绝'
    Assert-True ($null -eq $script:MockRelease -and -not $script:MockEvents.Contains('create-draft')) '空自动说明不得建草稿'

    $scriptPath = (Join-Path $TestRepoRoot 'scripts\publish-release.ps1')
    $pwshExe = (Get-Command pwsh -ErrorAction Stop).Source
    $cliOut = & $pwshExe -NoProfile -File $scriptPath -Repo 'bad-repo' -Tag 'v0.2.1' -BundleDir $bundleOk -RepoRoot $gr 2>&1 | Out-String
    Assert-True ($LASTEXITCODE -eq 1 -and $cliOut -match 'owner/name') "CLI 参数错误退出码应为 1：$LASTEXITCODE $cliOut"

    # 7. 真实 pwsh -File 子进程 + PATH 前置 fake gh.cmd：验证 dot-source 不覆盖 CLI 参数、真实 gh 参数序列与退出码。
    $fakeBin = Join-Path $work 'fake-gh-bin'
    New-Item -ItemType Directory -Path $fakeBin -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $TestRepoRoot 'scripts\tests\fake-gh.ps1') -Destination (Join-Path $fakeBin 'fake-gh.ps1')
    $ghCmdText = '@echo off' + "`r`n" + 'pwsh -NoProfile -File "%~dp0fake-gh.ps1" %*' + "`r`n"
    [IO.File]::WriteAllText((Join-Path $fakeBin 'gh.cmd'), $ghCmdText, [Text.UTF8Encoding]::new($false))
    $stateFile = Join-Path $work 'fake-gh-state.json'
    $initState = [ordered]@{ tagObjSha = $tagObjSha; commitSha = $A; nextId = 600; releases = @(); log = @() }
    [IO.File]::WriteAllText($stateFile, ($initState | ConvertTo-Json -Depth 20) + "`n", [Text.UTF8Encoding]::new($false))
    $savedPathEnv = $env:Path
    $savedFakeState = $env:FAKE_GH_STATE
    $savedGhTok2 = $env:GH_TOKEN
    $savedReqAuth = $env:FAKE_GH_REQUIRE_AUTH
    try {
        $env:Path = "$fakeBin;$env:Path"
        $env:FAKE_GH_STATE = $stateFile
        $env:GH_TOKEN = ('dummy-cred-' + 'val-123')
        $env:FAKE_GH_REQUIRE_AUTH = '1'
        $env:GITHUB_ACTIONS = 'true'
        $env:GITHUB_REF = 'refs/tags/v0.2.1'
        $env:GITHUB_REF_NAME = 'v0.2.1'
        $env:GITHUB_SHA = $A

        $cli1 = & $pwshExe -NoProfile -File $scriptPath -Tag 'v0.2.1' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead 2>&1 | Out-String
        $exit1 = $LASTEXITCODE
        Assert-True ($exit1 -eq 0) "真实 CLI 首次发布应退出 0，实际 $exit1：$cli1"
        $st1 = Get-Content -LiteralPath $stateFile -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True (@($st1.releases).Count -eq 1 -and $st1.releases[0].draft -eq $false -and @($st1.releases[0].assets).Count -eq 2) 'CLI 首次后恰好 1 个已发布 Release 与 2 个资产'
        Assert-True ($st1.releases[0].body -match 'notes from fake gh') 'CLI 写入自动说明 body'
        $l1 = @($st1.log)
        $seqIdx = @([Array]::IndexOf($l1, 'preflight-get'), [Array]::IndexOf($l1, 'list-releases'), [Array]::IndexOf($l1, 'gen-notes'), [Array]::IndexOf($l1, 'create-draft'), [Array]::IndexOf($l1, 'upload-absolute'), [Array]::IndexOf($l1, 'get-draft'), [Array]::IndexOf($l1, 'publish-patch'), [Array]::LastIndexOf($l1, 'get-final'))
        for ($j = 0; $j -lt $seqIdx.Count; $j++) { Assert-True ($seqIdx[$j] -ge 0) "CLI 状态日志缺少事件（索引 $j）：$($l1 -join ',')" }
        for ($j = 1; $j -lt $seqIdx.Count; $j++) { Assert-True ($seqIdx[$j] -gt $seqIdx[$j - 1]) "CLI 状态事件顺序错：$($l1 -join ',')" }

        # 第二次发布同一标签：禁止覆盖且退出 1，不产生任何新的创建/上传/发布动作
        $cli2 = & $pwshExe -NoProfile -File $scriptPath -Tag 'v0.2.1' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead 2>&1 | Out-String
        $exit2 = $LASTEXITCODE
        Assert-True ($exit2 -eq 1 -and $cli2 -match '禁止覆盖') "重复发布必须退出 1 并提示禁止覆盖，实际 $exit2：$cli2"
        $st2 = Get-Content -LiteralPath $stateFile -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True (-not ($l1 -contains 'upload')) '不得出现旧的相对路径 upload 事件'
        $we1 = @($l1 | Where-Object { $_ -in @('create-draft', 'upload-absolute', 'publish-patch') }).Count
        Assert-True (@($st2.releases).Count -eq 1 -and @($st2.log | Where-Object { $_ -in @('create-draft', 'upload-absolute', 'publish-patch') }).Count -eq $we1) '禁止覆盖时不得产生新的创建/上传/PATCH 调用'

        # 版本不符标签：在调用任何 gh API 之前失败退出 1
        $env:GITHUB_REF = 'refs/tags/v0.2.8'; $env:GITHUB_REF_NAME = 'v0.2.8'
        $cli3 = & $pwshExe -NoProfile -File $scriptPath -Tag 'v0.2.8' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead 2>&1 | Out-String
        $exit3 = $LASTEXITCODE
        Assert-True ($exit3 -eq 1 -and $cli3 -match '不一致') "版本不符标签必须退出 1：$exit3 $cli3"
        $st3 = Get-Content -LiteralPath $stateFile -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True ($st3.log.Count -eq $st2.log.Count -and @($st3.releases).Count -eq 1) '标签守卫失败前不得调用任何 gh 接口'

        $draftStateFile = Join-Path $work 'draft-only-state.json'
        $dObj = [pscustomobject]@{ id = 555; tag_name = 'v0.2.1'; name = 'd'; body = 'b'; draft = $true; assets = @() }
        $initD = [ordered]@{ tagObjSha = $tagObjSha; commitSha = $A; nextId = 600; releases = @($dObj); log = @() }
        [IO.File]::WriteAllText($draftStateFile, ($initD | ConvertTo-Json -Depth 20) + "`n", [Text.UTF8Encoding]::new($false))
        $env:FAKE_GH_STATE = $draftStateFile
        $cliDraft = & $pwshExe -NoProfile -File $scriptPath -Tag 'v0.2.1' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead 2>&1 | Out-String
        Assert-True ($LASTEXITCODE -eq 1 -and $cliDraft -match '禁止覆盖') "tag 查询返回 404 但列表有同名草稿时必须退出 1：$cliDraft"
        $stD = Get-Content -LiteralPath $draftStateFile -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True (@($stD.releases).Count -eq 1 -and $stD.releases[0].draft -eq $true -and ($stD.log -contains 'list-releases') -and -not ($stD.log -contains 'create-draft')) '已有草稿必须被列表查出且不被改动'

        $partialStateFile = Join-Path $work 'partial-upload-state.json'
        $initP = [ordered]@{ tagObjSha = $tagObjSha; commitSha = $A; nextId = 600; failUploadAfterFirst = $true; releases = @(); log = @() }
        [IO.File]::WriteAllText($partialStateFile, ($initP | ConvertTo-Json -Depth 20) + "`n", [Text.UTF8Encoding]::new($false))
        $env:FAKE_GH_STATE = $partialStateFile
        $cliPartial = & $pwshExe -NoProfile -File $scriptPath -Tag 'v0.2.1' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead 2>&1 | Out-String
        Assert-True ($LASTEXITCODE -eq 1 -and $cliPartial -match '保持未公开') "部分上传失败必须退出 1 且提示保持未公开：$cliPartial"
        $stP = Get-Content -LiteralPath $partialStateFile -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True (@($stP.releases).Count -eq 1 -and $stP.releases[0].draft -eq $true -and -not ($stP.log -contains 'publish-patch') -and @($stP.releases[0].assets).Count -eq 1) '部分上传失败时只能有一个私有草稿且无发布 PATCH'
    } finally {
        $env:Path = $savedPathEnv
        if ($null -eq $savedFakeState) { Remove-Item Env:FAKE_GH_STATE -ErrorAction SilentlyContinue } else { $env:FAKE_GH_STATE = $savedFakeState }
        if ($null -eq $savedGhTok2) { Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue } else { $env:GH_TOKEN = $savedGhTok2 }
        if ($null -eq $savedReqAuth) { Remove-Item Env:FAKE_GH_REQUIRE_AUTH -ErrorAction SilentlyContinue } else { $env:FAKE_GH_REQUIRE_AUTH = $savedReqAuth }
    }

    # 模拟发布者把已签名 APK 送到同一草稿，不把签名密钥交给 Actions。
    New-Item -ItemType Directory -Path (Join-Path $gr 'android/app') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $gr 'android/app/build.gradle.kts') -Value '// fixture'
    [void](Invoke-PubGit $gr @('add', 'android'))
    [void](Invoke-PubGit $gr @('commit', '-qm', 'Android'))
    $A = Invoke-PubGit $gr @('rev-parse', 'HEAD')
    [void](Invoke-PubGit $gr @('update-ref', 'refs/remotes/origin/main', $A))
    [void](Invoke-PubGit $gr @('tag', '-a', '-f', 'v0.2.1', '-m', 'no apk', $A))
    Assert-Throws { Invoke-PublishWithMock } 'Android-APK' '有安卓工程时标签必须绑定 APK'
    $apkName = 'MyLifeOS-v0.2.1-android.apk'
    $apkPath = Join-Path $bundleOk $apkName
    [IO.File]::WriteAllText($apkPath, 'apk')
    $digest = (Get-FileHash -LiteralPath $apkPath).Hash.ToLowerInvariant()
    [void](Invoke-PubGit $gr @('tag', '-a', '-f', 'v0.2.1', '-m', "Android-APK: $digest 3", $A))
    $script:MockTagObjSha = Invoke-PubGit $gr @('rev-parse', 'refs/tags/v0.2.1')
    $script:MockPeeledCommit = $A
    foreach ($hash in @(('0' * 64), $digest)) {
        Reset-PublishMock
        $script:MockAssets[$apkName] = @{ name = $apkName; size = 3; state = 'uploaded'; digest = "sha256:$hash" }
        if ($hash -ne $digest) {
            Assert-Throws { Invoke-PublishWithMock } 'digest' '拒绝签名包哈希不符'
            Assert-True ($script:MockPatchCalls -eq 0) 'APK 不匹配不得公开'
        } else {
            $both = Invoke-PublishWithMock
            Assert-True ($both.ok -and $script:MockAssets.Count -eq 3 -and $script:MockPatchCalls -eq 1) '双端产物齐全时只发布一次'
        }
    }
    $sums = Join-Path $bundleOk 'SHA256SUMS.txt'
    Assert-True ((Get-Content -LiteralPath $sums) -ccontains "$digest  $apkName") '校验清单必须包含 APK'
    [IO.File]::WriteAllText($apkPath, 'tampered')
    Assert-Throws { Assert-PortableBundle (Join-Path $bundleOk $both.zip) $sums '0.2.1' } 'APK SHA-256' '拒绝被篡改的 APK'
    Write-Host 'PASS publish-release.test.ps1'
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($envKey in $savedGhEnv.Keys) { [Environment]::SetEnvironmentVariable($envKey, $savedGhEnv[$envKey]) }
}
