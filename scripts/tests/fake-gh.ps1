# Test-only local stand-in for gh CLI: operates only on $env:FAKE_GH_STATE JSON, never network.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$statePath = $env:FAKE_GH_STATE
if (-not $statePath -or -not (Test-Path -LiteralPath $statePath)) { [Console]::Error.WriteLine('FAKE_GH_STATE missing'); exit 99 }

function Read-State { return (Get-Content -LiteralPath $statePath -Raw -Encoding utf8 | ConvertFrom-Json) }
function Write-State($State) { [IO.File]::WriteAllText($statePath, ($State | ConvertTo-Json -Depth 30) + "`n", [Text.UTF8Encoding]::new($false)) }
function Add-Log([string]$Event) { $script:S = Read-State; $script:S.log = @($script:S.log) + @($Event); Write-State $script:S }
function Stop-Http([int]$Code, [string]$Text) { [Console]::Error.WriteLine("gh: $Text (HTTP $Code)"); exit 1 }
function Out-Json($Obj) { [Console]::Out.WriteLine(($Obj | ConvertTo-Json -Depth 30 -Compress)); exit 0 }
# mock upload uses upload_url

$script:LastPartialFailed = $false
function Add-FakeAsset([int64]$ReleaseId, [string]$AssetName, [string]$FilePath) {
    if (-not $FilePath -or -not (Test-Path -LiteralPath $FilePath -PathType Leaf)) { Stop-Http 400 'asset file missing' }
    $state = Read-State
    $rel = ($state.releases | Where-Object { $_.id -eq $ReleaseId } | Select-Object -First 1)
    if (-not $rel) { Stop-Http 404 'release id not found' }
    if (@($rel.assets | Where-Object { $_.name -eq $AssetName }).Count -gt 0) { Stop-Http 422 'already_exists' }
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $FilePath).Hash.ToLowerInvariant()
    $asset = [pscustomobject]@{ id = [int64]$state.nextId + 1000 + @($rel.assets).Count; name = $AssetName; size = [int64](Get-Item -LiteralPath $FilePath).Length; digest = "sha256:$hash"; state = 'uploaded' }
    $rel.assets = @($rel.assets) + @($asset)
    $script:LastPartialFailed = ($state.PSObject.Properties['failUploadAfterFirst'] -and $state.failUploadAfterFirst -and -not $state.PSObject.Properties['failUploadTriggered'])
    if ($script:LastPartialFailed) { $state | Add-Member -NotePropertyName failUploadTriggered -NotePropertyValue $true -Force }
    Write-State $state
    Add-Log 'upload-absolute'
    if ($script:LastPartialFailed) { Stop-Http 500 'simulated partial upload failure after first asset' }
    return $asset
}

$rest = @($args)
if ($rest.Count -lt 2) { Stop-Http 400 'too few arguments' }

if ($rest[0] -eq 'release') { Stop-Http 400 'legacy release subcommand forbidden in test; use REST asset POST by draft ID' }

if ($rest[0] -ne 'api') { Stop-Http 400 'only api and release upload supported' }
$mIdx = [Array]::IndexOf($rest, '--method')
if ($mIdx -lt 0 -or $mIdx + 2 -ge $rest.Count) { Stop-Http 400 'missing --method' }
$method = $rest[$mIdx + 1]
$path = $rest[$mIdx + 2]
$purePath = ($path -split '\?')[0]
$inIdx = [Array]::IndexOf($rest, '--input')
$body = if ($inIdx -ge 0 -and $purePath -notmatch '/assets$') { Get-Content -LiteralPath $rest[$inIdx + 1] -Raw -Encoding utf8 | ConvertFrom-Json } else { $null }

$state = Read-State

if ($env:FAKE_GH_REQUIRE_AUTH -eq '1') {
    $cred = [Environment]::GetEnvironmentVariable('GH_TOKEN')
    if (-not $cred) { Stop-Http 401 'mock 缺少环境鉴权凭据' }
    $joinedArgs = $rest -join ' '
    if ($joinedArgs.IndexOf($cred, [StringComparison]::Ordinal) -ge 0) { Stop-Http 400 '凭据值不得出现在参数列表中' }
}
if ($path.Contains('://')) {
    $uUp = [Uri]$path
    $prefix = '/repos/octo/test/releases/'
    if ($method -ne 'POST' -or $uUp.Scheme -ne 'https' -or $uUp.Host -ne 'uploads.github.com' -or -not $uUp.AbsolutePath.StartsWith($prefix) -or -not $uUp.AbsolutePath.EndsWith('/assets')) {
        Stop-Http 403 'absolute URL host or path rejected by mock'
    }
    $midPart = $uUp.AbsolutePath.Substring($prefix.Length)
    $relId = [int64]($midPart.Substring(0, $midPart.Length - '/assets'.Length))
    $assetName = $null
    if ($uUp.Query.StartsWith('?name=')) { $assetName = [Uri]::UnescapeDataString($uUp.Query.Substring(6)) }
    if (-not $assetName) { Stop-Http 400 'missing name query param' }
    $assetUp = if ($inIdx -ge 0) { $rest[$inIdx + 1] } else { $null }
    $okAsset = Add-FakeAsset -ReleaseId $relId -AssetName $assetName -FilePath $assetUp
    Out-Json $okAsset
}

if ($method -eq 'GET') {
    if ($path.StartsWith('repos/octo/test/releases/tags/')) {
        $tag = $path.Substring('repos/octo/test/releases/tags/'.Length)
        Add-Log 'preflight-get'
        $allowDraft = ($state.PSObject.Properties['tagLookupReturnsDrafts'] -and $state.tagLookupReturnsDrafts) -or $false
        $found = ($state.releases | Where-Object { $_.tag_name -eq $tag -and ($_.draft -eq $false -or $allowDraft) } | Select-Object -First 1)
        if ($found) { Out-Json $found } else { Stop-Http 404 'Not Found' }
    }
    if ($purePath -eq 'repos/octo/test/releases') {
        Add-Log 'list-releases'
        if ($state.PSObject.Properties['listHttpError'] -and $state.listHttpError) { Stop-Http ([int]$state.listHttpError) 'list forbidden' }
        $page = 1; $perPage = 100
        if ($path -match '[?&]page=(\d+)') { $page = [int]$Matches[1] }
        if ($path -match '[?&]per_page=(\d+)') { $perPage = [int]$Matches[1] }
        for ($k = 0; $k -lt $rest.Count - 1; $k++) {
            if ($rest[$k] -eq '-f' -and $rest[$k + 1] -like 'page=*') { $page = [int]$rest[$k + 1].Substring(5) }
            if ($rest[$k] -eq '-f' -and $rest[$k + 1] -like 'per_page=*') { $perPage = [int]$rest[$k + 1].Substring(9) }
        }
        $slice = @(@($state.releases) | Select-Object -Skip (($page - 1) * $perPage) -First $perPage)
        $jsonItems = @($slice | ForEach-Object { $_ | ConvertTo-Json -Depth 30 -Compress })
        [Console]::Out.WriteLine('[' + ($jsonItems -join ',') + ']')
        exit 0
    }
    if ($path.StartsWith('repos/octo/test/git/ref/tags/')) {
        Out-Json ([ordered]@{ object = [ordered]@{ sha = $state.tagObjSha; type = 'tag' } })
    }
    if ($path.StartsWith('repos/octo/test/git/tags/')) {
        Out-Json ([ordered]@{ sha = $state.tagObjSha; object = [ordered]@{ sha = $state.commitSha; type = 'commit' } })
    }
    if ($path -match '^repos/octo/test/releases/(\d+)$') {
        $id = [int64]$Matches[1]
        $rel = ($state.releases | Where-Object { $_.id -eq $id } | Select-Object -First 1)
        if (-not $rel) { Stop-Http 404 'release id not found' }
        Add-Log $(if ($rel.draft) { 'get-draft' } else { 'get-final' })
        Out-Json $rel
    }
    Stop-Http 400 "unsupported GET $path"
}

if ($purePath.EndsWith('/assets')) { Stop-Http 400 'relative asset path forbidden; use absolute upload URL' }

if ($method -eq 'POST' -and $path -eq 'repos/octo/test/releases/generate-notes') {
    Add-Log 'gen-notes'
    Out-Json ([ordered]@{ name = 'auto'; body = "## What's Changed`n* notes from fake gh" })
}
if ($method -eq 'POST' -and $path -eq 'repos/octo/test/releases') {
    if (-not $body -or $body.draft -ne $true) { Stop-Http 400 'expected draft=true on create' }
    $state = Read-State
    $state.nextId = [int]$state.nextId + 1
    $rel = [ordered]@{
        id = $state.nextId
        tag_name = $body.tag_name
        name = $body.name
        body = $body.body
        draft = $true
        prerelease = $false
        upload_url = ('https://uploads.github.com' + '/repos/octo/test/releases/' + [string]$state.nextId + '/assets{?name,label}')
        html_url = ('https://github.invalid/releases/' + $state.nextId)
        assets = @()
    }
    $state.releases = @($state.releases) + @($rel)
    Write-State $state
    Add-Log 'create-draft'
    Out-Json $rel
}
if ($method -eq 'PATCH' -and $path -match '^repos/octo/test/releases/(\d+)$') {
    $id = [int64]$Matches[1]
    $state = Read-State
    $rel = ($state.releases | Where-Object { $_.id -eq $id } | Select-Object -First 1)
    if (-not $rel) { Stop-Http 404 'release id not found' }
    Add-Log 'publish-patch'
    $state = Read-State
    $rel = ($state.releases | Where-Object { $_.id -eq $id } | Select-Object -First 1)
    $rel.draft = [bool]$body.draft
    Write-State $state
    Out-Json $rel
}
Stop-Http 400 "unsupported $method $path"
