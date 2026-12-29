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
        prerelease = $false
        html_url = $script:MockRelease.html_url
        assets = $assets
    }
}

function Invoke-GhCli([string[]]$Arguments) {
    if ($Arguments[0] -ne 'api') { throw "Mock 禁止非 api 的 gh 调用：$($Arguments -join ' ')" }
    $mIdx = [Array]::IndexOf($Arguments, '--method')
    $method = $Arguments[$mIdx + 1]
    $path = $Arguments[$mIdx + 2]

    if ($method -eq 'GET') {
        if ($path.StartsWith('repos/octo/test/releases/tags/')) {
            $script:MockEvents.Add('get-existing')
            if ($script:MockExistingError -eq '403') { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Forbidden (HTTP 403)' } }
            $found = if ($script:MockRelease) { (Get-MockReleaseView) } elseif ($script:MockInitialExisting) { $script:MockInitialExisting } else { $null }
            if ($found) { return (Respond-MockJson $found) }
            return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Not Found (HTTP 404)' }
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
            if ($script:MockFailMode -eq 'get-draft-500') { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Internal Server Error (HTTP 500)' } }
            $script:MockEvents.Add($(if ($script:MockRelease.draft) { 'get-draft' } else { 'get-final' }))
            return (Respond-MockJson (Get-MockReleaseView))
        }
        throw "Mock 未覆盖的 GET：$path"
    }

    $inIdx = [Array]::IndexOf($Arguments, '--input')
    $bodyObj = if ($inIdx -ge 0) { [IO.File]::ReadAllText($Arguments[$inIdx + 1]) | ConvertFrom-Json } else { $null }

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
            html_url = 'https://github.invalid/octo/test/releases/tag/v0.2.1'
        }
        return (Respond-MockJson (Get-MockReleaseView))
    }
    if ($method -eq 'PATCH' -and $path -match '^repos/octo/test/releases/(\d+)$') {
        $script:MockEvents.Add('patch-publish')
        $script:MockPatchCalls++
        if ($script:MockFailMode -eq 'patch-500') { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Server Error (HTTP 500)' } }
        if ($script:MockFailMode -ne 'patch-response-ok-get-draft') { $script:MockRelease.draft = [bool]$bodyObj.draft }
        $view = Get-MockReleaseView
        if ($script:MockFailMode -eq 'patch-response-ok-get-draft') { $view.draft = $false }
        return (Respond-MockJson $view)
    }
    throw "Mock 禁止的写请求（含 DELETE 或非预期端点）：$method $path"
}

function Invoke-ReleaseAssetUpload([string]$Repo, [string]$Tag, [string[]]$Files) {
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

    Reset-PublishMock
    $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
    $okRes = Invoke-PublishWithMock
    Assert-True ($okRes.ok -and $okRes.version -eq '0.2.1') '正路径返回 ok'
    $expectedZipSha = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $bundleOk 'MyLifeOS-v0.2.1-windows-x64.zip')).Hash.ToLowerInvariant()
    Assert-True ($okRes.zip_sha256 -eq $expectedZipSha) '返回结果中的 zip_sha256 必须等于已验证包哈希'
    $ev = $script:MockEvents
    $orderIdx = @($ev.IndexOf('get-existing'), $ev.IndexOf('gen-notes'), $ev.IndexOf('create-draft'), $ev.IndexOf('upload'), $ev.IndexOf('patch-publish'), $ev.LastIndexOf('get-final'))
    Assert-True (@($orderIdx | Where-Object { $_ -lt 0 }).Count -eq 0) "关键事件缺失：$($ev -join ',')"
    for ($i = 1; $i -lt $orderIdx.Count; $i++) { Assert-True ($orderIdx[$i] -gt $orderIdx[$i - 1]) "事件顺序错误：$($ev -join ' -> ')" }
    Assert-True ($script:MockRelease.draft -eq $false -and $script:MockPatchCalls -eq 1) '正路径只发布一次'
    Assert-True ($script:MockRelease.body -match 'auto note entry from GitHub' -and $script:MockRelease.name -eq 'MyLifeOS v0.2.1') '自动说明写入 release body'
    Assert-True ($script:MockUploadedFiles.Count -eq 2) '上传恰好 zip 与 sums 两个文件'

    foreach ($existingKind in 'published', 'draft', 'forbidden') {
        Reset-PublishMock
        $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
        if ($existingKind -eq 'forbidden') { $script:MockExistingError = '403' }
        else { $script:MockInitialExisting = [pscustomobject]@{ id = 900; draft = ($existingKind -eq 'draft') } }
        $pattern = if ($existingKind -eq 'forbidden') { 'HTTP 403' } else { '禁止覆盖' }
        Assert-Throws { Invoke-PublishWithMock | Out-Null } $pattern "已有 Release 场景 $existingKind"
        foreach ($forbiddenEvent in 'gen-notes', 'create-draft', 'upload', 'patch-publish') {
            Assert-True (-not $script:MockEvents.Contains($forbiddenEvent)) "场景 $existingKind 不得发生 $forbiddenEvent"
        }
        Assert-True ($script:MockPatchCalls -eq 0) "场景 $existingKind 不得 PATCH"
    }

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

    $postDraftFailModes = @('upload-partial-fail', 'asset-digest-bad', 'asset-size-bad', 'asset-state-starter', 'draft-flag-false', 'get-draft-500', 'patch-500', 'patch-response-ok-get-draft')
    foreach ($mode in $postDraftFailModes) {
        Reset-PublishMock
        $script:MockTagObjSha = $tagObjSha; $script:MockPeeledCommit = $A
        $script:MockFailMode = $mode
        Assert-Throws { Invoke-PublishWithMock | Out-Null } $null "失败模式 $mode"
        Assert-True ($null -ne $script:MockRelease) "模式 $mode 应该已创建草稿"
        if ($mode -ne 'draft-flag-false') {
            Assert-True ($script:MockRelease.draft -eq $true) "模式 $mode 失败后 Release 必须仍是 draft，不能公开残缺版本"
        } else {
            Assert-True (-not $script:MockEvents.Contains('upload')) 'API 返回非草稿时禁止上传'
        }
        if ($mode -ne 'patch-500' -and $mode -ne 'patch-response-ok-get-draft') {
            Assert-True ($script:MockPatchCalls -eq 0) "模式 $mode 在验证完成前不得调用发布 PATCH（实际 $($script:MockPatchCalls) 次）"
        }
    }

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
    try {
        $env:Path = "$fakeBin;$env:Path"
        $env:FAKE_GH_STATE = $stateFile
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
        $seqIdx = @([Array]::IndexOf($l1, 'preflight-get'), [Array]::IndexOf($l1, 'gen-notes'), [Array]::IndexOf($l1, 'create-draft'), [Array]::IndexOf($l1, 'upload'), [Array]::IndexOf($l1, 'get-draft'), [Array]::IndexOf($l1, 'publish-patch'), [Array]::LastIndexOf($l1, 'get-final'))
        for ($j = 0; $j -lt $seqIdx.Count; $j++) { Assert-True ($seqIdx[$j] -ge 0) "CLI 状态日志缺少事件（索引 $j）：$($l1 -join ',')" }
        for ($j = 1; $j -lt $seqIdx.Count; $j++) { Assert-True ($seqIdx[$j] -gt $seqIdx[$j - 1]) "CLI 状态事件顺序错：$($l1 -join ',')" }

        # 第二次发布同一标签：禁止覆盖且退出 1，不产生任何新的创建/上传/发布动作
        $cli2 = & $pwshExe -NoProfile -File $scriptPath -Tag 'v0.2.1' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead 2>&1 | Out-String
        $exit2 = $LASTEXITCODE
        Assert-True ($exit2 -eq 1 -and $cli2 -match '禁止覆盖') "重复发布必须退出 1 并提示禁止覆盖，实际 $exit2：$cli2"
        $st2 = Get-Content -LiteralPath $stateFile -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True (@($st2.releases).Count -eq 1 -and @($st2.log | Where-Object { $_ -in @('create-draft', 'upload', 'publish-patch') }).Count -eq 3) '禁止覆盖时不得产生新的创建/上传/PATCH 调用'

        # 版本不符标签：在调用任何 gh API 之前失败退出 1
        $env:GITHUB_REF = 'refs/tags/v0.2.8'; $env:GITHUB_REF_NAME = 'v0.2.8'
        $cli3 = & $pwshExe -NoProfile -File $scriptPath -Tag 'v0.2.8' -Repo 'octo/test' -BundleDir $bundleOk -RepoRoot $gr -MainRef 'refs/remotes/origin/main' -ExpectedCommit $A -CheckHead 2>&1 | Out-String
        $exit3 = $LASTEXITCODE
        Assert-True ($exit3 -eq 1 -and $cli3 -match '不一致') "版本不符标签必须退出 1：$exit3 $cli3"
        $st3 = Get-Content -LiteralPath $stateFile -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True ($st3.log.Count -eq $st2.log.Count -and @($st3.releases).Count -eq 1) '标签守卫失败前不得调用任何 gh 接口'
    } finally {
        $env:Path = $savedPathEnv
        if ($null -eq $savedFakeState) { Remove-Item Env:FAKE_GH_STATE -ErrorAction SilentlyContinue } else { $env:FAKE_GH_STATE = $savedFakeState }
    }

    Write-Host 'PASS publish-release.test.ps1'
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($envKey in $savedGhEnv.Keys) { [Environment]::SetEnvironmentVariable($envKey, $savedGhEnv[$envKey]) }
}
