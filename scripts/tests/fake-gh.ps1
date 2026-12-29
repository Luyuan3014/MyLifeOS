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

$rest = @($args)
if ($rest.Count -lt 2) { Stop-Http 400 'too few arguments' }

if ($rest[0] -eq 'release' -and $rest[1] -eq 'upload') {
    if ($rest -contains '--clobber') { Stop-Http 400 'clobber is forbidden' }
    $tag = $rest[2]
    $files = @()
    for ($i = 3; $i -lt $rest.Count; $i++) {
        if ($rest[$i] -eq '--repo') { $i++; continue }
        if (-not $rest[$i].StartsWith('-')) { $files += $rest[$i] }
    }
    $state = Read-State
    $rel = ($state.releases | Where-Object { $_.tag_name -eq $tag } | Select-Object -First 1)
    if (-not $rel) { Stop-Http 404 'release not found' }
    foreach ($f in $files) {
        $name = Split-Path -Leaf $f
        if (@($rel.assets | Where-Object { $_.name -eq $name }).Count -gt 0) { Stop-Http 422 'already_exists' }
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $f).Hash.ToLowerInvariant()
        $asset = [pscustomobject]@{ id = ($state.nextId + 1000); name = $name; size = [int64](Get-Item -LiteralPath $f).Length; digest = "sha256:$hash"; state = 'uploaded' }
        $rel.assets = @($rel.assets) + @($asset)
    }
    Write-State $state
    Add-Log 'upload'
    exit 0
}

if ($rest[0] -ne 'api') { Stop-Http 400 'only api and release upload supported' }
$mIdx = [Array]::IndexOf($rest, '--method')
if ($mIdx -lt 0 -or $mIdx + 2 -ge $rest.Count) { Stop-Http 400 'missing --method' }
$method = $rest[$mIdx + 1]
$path = $rest[$mIdx + 2]
$inIdx = [Array]::IndexOf($rest, '--input')
$body = if ($inIdx -ge 0) { Get-Content -LiteralPath $rest[$inIdx + 1] -Raw -Encoding utf8 | ConvertFrom-Json } else { $null }

$state = Read-State

if ($method -eq 'GET') {
    if ($path.StartsWith('repos/octo/test/releases/tags/')) {
        $tag = $path.Substring('repos/octo/test/releases/tags/'.Length)
        Add-Log 'preflight-get'
        $found = ($state.releases | Where-Object { $_.tag_name -eq $tag } | Select-Object -First 1)
        if ($found) { Out-Json $found } else { Stop-Http 404 'Not Found' }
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
