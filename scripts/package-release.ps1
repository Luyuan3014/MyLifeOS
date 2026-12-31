[CmdletBinding()]
param(
    [string]$RootDir = '',
    [string]$DistDir = '',
    [string]$OutDir = '',
    [string]$LicenseDir = '',
    [string]$ZipPath = '',
    [string]$Sha256SumsPath = '',
    [string]$ExpectedVersion = '',
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$PackageRoot = if ($RootDir) { (Resolve-Path $RootDir).Path } else { (Resolve-Path (Join-Path $PSScriptRoot '..')).Path }
$WebViewSdkVersion = '1.0.4443.33'
$PackageTestPrefix = 'mylifeos-pack-'

function Get-RootProductVersion([string]$Root) {
    $path = Join-Path $Root 'package.blood'
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "缺少根包清单：$path" }
    $text = [IO.File]::ReadAllText($path)
    if ($text -notmatch '(?m)^\s*version:\s*"(\d+\.\d+\.\d+)"\s*$') { throw "$path 缺少有效产品版本号。" }
    return $Matches[1]
}

function Get-ExpectedDistFiles {
    return @('MyLifeOS.exe', 'webview_core.dll', '档案格式.md', 'manifest.json', 'ui/dist/app.js', 'ui/dist/index.html', 'ui/dist/style.css')
}

function Assert-ExactStringSet([string[]]$Actual, [string[]]$Expected, [string]$Label) {
    $a = @($Actual | Sort-Object) -join "`n"
    $b = @($Expected | Sort-Object) -join "`n"
    if ($a -ne $b) {
        throw "${Label}不符合预期。期望：[$($Expected -join ', ')]；实际：[$($Actual -join ', ')]"
    }
}

function Get-RelativeFileList([string]$BaseDir) {
    $base = [IO.Path]::GetFullPath($BaseDir).TrimEnd('\')
    return @(
        Get-ChildItem -LiteralPath $base -Recurse -File -Force |
            ForEach-Object { ($_.FullName.Substring($base.Length)).TrimStart('\').Replace('\', '/') } |
            Sort-Object
    )
}

function Assert-DistIntegrity([string]$DistDir, [string]$ExpectedVersion, [string[]]$AllowedExtra = @()) {
    if (-not (Test-Path -LiteralPath $DistDir -PathType Container)) { throw "缺少 dist 目录：$DistDir" }
    $baseExpected = @(Get-ExpectedDistFiles)
    $expectedAll = @($baseExpected + $AllowedExtra)
    Assert-ExactStringSet (Get-RelativeFileList $DistDir) $expectedAll '目录文件清单'

    $manifestPath = Join-Path $DistDir 'manifest.json'
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding utf8 | ConvertFrom-Json
    if ($manifest.product -ne 'MyLifeOS' -or $manifest.version -ne $ExpectedVersion) {
        throw "发布清单 product/version 不匹配：$($manifest.product) $($manifest.version)（期望 MyLifeOS $ExpectedVersion）"
    }
    $manifestFiles = @($manifest.files)
    $expectedInner = @($baseExpected | Where-Object { $_ -ne 'manifest.json' })
    Assert-ExactStringSet @($manifestFiles | ForEach-Object { [string]$_.path }) $expectedInner 'manifest.files 路径'

    foreach ($entry in $manifestFiles) {
        $rel = [string]$entry.path
        $local = Join-Path $DistDir $rel.Replace('/', '\')
        $item = Get-Item -LiteralPath $local -Force
        if ($item.Length -ne [int64]$entry.size) { throw "manifest 文件大小不匹配：$rel（清单 $($entry.size)，实际 $($item.Length)）" }
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $local).Hash.ToLowerInvariant()
        if ($hash -ne ([string]$entry.sha256).ToLowerInvariant()) { throw "manifest 文件 SHA-256 不匹配：$rel" }
    }
}

function Get-ThirdPartyLicenseMap([string]$Root) {
    $map = @(
        @{ kind = 'file'; source = (Join-Path $Root 'ui\node_modules\react\LICENSE'); target = 'licenses/react-LICENSE.txt' },
        @{ kind = 'file'; source = (Join-Path $Root 'ui\node_modules\react-dom\LICENSE'); target = 'licenses/react-dom-LICENSE.txt' },
        @{ kind = 'file'; source = (Join-Path $Root 'ui\node_modules\scheduler\LICENSE'); target = 'licenses/scheduler-LICENSE.txt' },
        @{ kind = 'file'; source = (Join-Path $Root 'ui\node_modules\lucide-react\LICENSE'); target = 'licenses/lucide-react-LICENSE.txt' },
        @{ kind = 'file'; source = (Join-Path $Root 'ui\node_modules\tailwindcss\LICENSE'); target = 'licenses/tailwindcss-LICENSE.txt' },
        @{ kind = 'file'; source = (Join-Path $Root 'ui\node_modules\@fontsource-variable\jura\LICENSE'); target = 'licenses/font-jura-OFL.txt' },
        @{ kind = 'file'; source = (Join-Path $Root 'ui\node_modules\@fontsource-variable\geist-mono\LICENSE'); target = 'licenses/font-geist-mono-OFL.txt' }
    )
    $bloodExe = if ($env:BLOOD_EXE) { $env:BLOOD_EXE } else { Join-Path $env:LOCALAPPDATA 'Blood\toolchains\v0.0.28\bin\blood.exe' }
    $bloodRoot = Split-Path -Parent (Split-Path -Parent $bloodExe)
    $map += @(
        @{ kind = 'file'; source = (Join-Path $bloodRoot 'LICENSE'); target = 'licenses/blood-LICENSE.txt' },
        @{ kind = 'file'; source = (Join-Path $bloodRoot 'THIRD-PARTY-NOTICES.md'); target = 'licenses/blood-THIRD-PARTY-NOTICES.md' },
        @{ kind = 'file'; source = (Join-Path $bloodRoot 'UNICODE-LICENSE.txt'); target = 'licenses/blood-UNICODE-LICENSE.txt' }
    )
    $wvCache = if ($env:MYLIFEOS_WEBVIEW2_CACHE) { $env:MYLIFEOS_WEBVIEW2_CACHE } else { Join-Path $env:LOCALAPPDATA 'MyLifeOS\cache\webview2' }
    $nupkg = Join-Path $wvCache "$WebViewSdkVersion\microsoft.web.webview2.$WebViewSdkVersion.nupkg"
    $map += @{ kind = 'zip'; source = $nupkg; entry = 'LICENSE.txt'; target = 'licenses/webview2-LICENSE.txt' }
    return $map
}

function Copy-ThirdPartyLicenses([string]$Root, [string]$DestDir) {
    New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
    foreach ($item in (Get-ThirdPartyLicenseMap $Root)) {
        $dest = Join-Path $DestDir (Split-Path -Leaf $item.target)
        if (-not (Test-Path -LiteralPath $item.source -PathType Leaf)) { throw "缺少第三方许可来源：$($item.source)" }
        if ($item.kind -eq 'file') {
            if ((Get-Item -LiteralPath $item.source).Length -eq 0) { throw "第三方许可文件为空：$($item.source)" }
            Copy-Item -LiteralPath $item.source -Destination $dest -Force
        } else {
            $zip = [IO.Compression.ZipFile]::OpenRead($item.source)
            try {
                $entry = $zip.GetEntry($item.entry)
                if (-not $entry -or $entry.Length -eq 0) { throw "WebView2 nupkg 缺少许可条目：$($item.entry)" }
                $input = $entry.Open()
                try {
                    $output = [IO.File]::Create($dest)
                    try { $input.CopyTo($output) } finally { $output.Dispose() }
                } finally { $input.Dispose() }
            } finally { $zip.Dispose() }
        }
    }
}

function Remove-PackTempDir([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return }
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    $leaf = Split-Path -Leaf $full
    if (-not $full.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or -not $leaf.StartsWith($PackageTestPrefix, [StringComparison]::Ordinal)) {
        throw "拒绝清理非打包临时目录：$full"
    }
    Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
}

function Assert-PortableBundle([string]$ZipPath, [string]$Sha256SumsPath, [string]$ExpectedVersion) {
    foreach ($p in @($ZipPath, $Sha256SumsPath)) {
        if (-not (Test-Path -LiteralPath $p -PathType Leaf) -or (Get-Item -LiteralPath $p).Length -eq 0) { throw "缺少非空产物文件：$p" }
    }
    $zipName = Split-Path -Leaf $ZipPath
    $sumsText = ([IO.File]::ReadAllText($Sha256SumsPath) -replace "`r`n", "`n").Trim()
    $lines = @($sumsText -split "`n" | Where-Object { $_.Trim() })
    if ($lines.Count -eq 0) { throw 'SHA256SUMS.txt 为空。' }
    $matching = @()
    $apkName = $zipName -creplace '-windows-x64\.zip$', '-android.apk'
    $apkSeen = $false
    foreach ($line in $lines) {
        if ($line -cmatch '^([0-9a-f]{64})  (MyLifeOS-v\d+\.\d+\.\d+-android\.apk)$') {
            if ($apkSeen -or $Matches[2] -cne $apkName) { throw 'APK 校验条目重复或版本不一致。' }
            $apkSeen = $true
            $apkPath = Join-Path (Split-Path -Parent ([IO.Path]::GetFullPath($ZipPath))) $apkName
            if ((Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash -ne $Matches[1]) { throw 'APK SHA-256 与 SHA256SUMS.txt 不一致。' }
            continue
        }
        if ($line -notmatch '^([0-9a-fA-F]{64})  ([A-Za-z0-9][A-Za-z0-9._-]*\.zip)$') { throw "SHA256SUMS.txt 行格式非法：$line" }
        if ($Matches[2] -ceq $zipName) { $matching += $Matches[1].ToLowerInvariant() }
    }
    if ($matching.Count -ne 1) { throw "SHA256SUMS.txt 必须恰好包含一条 $zipName 记录，实际 $($matching.Count)。" }
    $zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $ZipPath).Hash.ToLowerInvariant()
    if ($zipHash -ne $matching[0]) { throw "ZIP SHA-256 与 SHA256SUMS.txt 不一致：$zipName" }

    $entries = @()
    $zip = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $entries = @($zip.Entries | Where-Object { -not $_.FullName.EndsWith('/') })
        $seen = @{}
        foreach ($e in $entries) {
            $name = $e.FullName
            if (-not $name -or $name.StartsWith('/') -or $name.StartsWith('\') -or $name.Contains(':') -or $name.Contains('//')) { throw "ZIP 条目路径非法：$name" }
            $segments = @($name -split '[/\\]')
            if ($segments -contains '..' -or $segments -contains '.') { throw "ZIP 条目包含目录跳转：$name" }
            $key = $name.ToLowerInvariant()
            if ($seen.ContainsKey($key)) { throw "ZIP 包含重复条目：$name" }
            $seen[$key] = $true
        }
        if ($entries.Count -eq 0) { throw 'ZIP 为空。' }

        $scratch = Join-Path ([IO.Path]::GetTempPath()) ($PackageTestPrefix + 'verify-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Path $scratch -Force | Out-Null
        try {
            $rootPrefix = [IO.Path]::GetFullPath($scratch).TrimEnd('\') + '\'
            foreach ($e in $entries) {
                $dest = [IO.Path]::GetFullPath((Join-Path $scratch ($e.FullName -replace '/', '\')))
                if (-not $dest.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw "ZIP 解压目标越界：$($e.FullName)" }
                New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
                [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $dest, $true)
            }
            $actual = @(Get-RelativeFileList $scratch)
            $distExpected = @(Get-ExpectedDistFiles)
            $extras = @($actual | Where-Object { $distExpected -notcontains $_ })
            $licenses = @($extras | Where-Object { $_.StartsWith('licenses/') -and $_.Length -gt 9 })
            foreach ($rel in $extras) {
                if ($rel -ne 'THIRD_PARTY_NOTICES.md' -and -not ($rel.StartsWith('licenses/') -and $rel.Length -gt 9)) {
                    throw "ZIP 包含非预期文件：$rel"
                }
            }
            if ($licenses.Count -eq 0) { throw 'ZIP 缺少 licenses/ 第三方许可文件。' }
            Assert-DistIntegrity $scratch $ExpectedVersion $extras
        } finally {
            Remove-PackTempDir $scratch
        }
    } finally {
        $zip.Dispose()
    }
    return [ordered]@{ version = $ExpectedVersion; zip = $zipName; sha256 = $zipHash; file_count = $entries.Count; license_count = $licenses.Count }
}

function Invoke-PortablePack([string]$Root, [string]$DistDir, [string]$OutDir, [string]$Version = '', [string]$LicenseDir = '') {
    if (-not $Version) { $Version = Get-RootProductVersion $Root }
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "产品版本格式非法：$Version" }
    Assert-DistIntegrity $DistDir $Version

    $zipName = "MyLifeOS-v$Version-windows-x64.zip"
    $scratch = Join-Path ([IO.Path]::GetTempPath()) ($PackageTestPrefix + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $scratch -Force | Out-Null
    try {
        $stage = Join-Path $scratch 'stage'
        New-Item -ItemType Directory -Path $stage -Force | Out-Null
        foreach ($child in (Get-ChildItem -LiteralPath $DistDir -Force)) {
            Copy-Item -LiteralPath $child.FullName -Destination $stage -Recurse -Force
        }
        $notices = Join-Path $Root 'THIRD_PARTY_NOTICES.md'
        if (-not (Test-Path -LiteralPath $notices -PathType Leaf)) { throw "缺少 $notices" }
        Copy-Item -LiteralPath $notices -Destination (Join-Path $stage 'THIRD_PARTY_NOTICES.md') -Force

        $stageLicenses = Join-Path $stage 'licenses'
        if ($LicenseDir) {
            if (-not (Test-Path -LiteralPath $LicenseDir -PathType Container)) { throw "LicenseDir 不存在：$LicenseDir" }
            Copy-Item -LiteralPath $LicenseDir -Destination $stageLicenses -Recurse -Force
            if (@(Get-RelativeFileList $stageLicenses).Count -eq 0) { throw "LicenseDir 为空：$LicenseDir" }
        } else {
            Copy-ThirdPartyLicenses $Root $stageLicenses
        }

        $zipOut = Join-Path $scratch $zipName
        [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipOut, [IO.Compression.CompressionLevel]::Optimal, $false)
        $zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipOut).Hash.ToLowerInvariant()
        $sumsOut = Join-Path $scratch 'SHA256SUMS.txt'
        [IO.File]::WriteAllText($sumsOut, "$zipHash  $zipName`n", [Text.UTF8Encoding]::new($false))
        $verify = Assert-PortableBundle $zipOut $sumsOut $Version

        New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
        $destZip = Join-Path $OutDir $zipName
        $destSums = Join-Path $OutDir 'SHA256SUMS.txt'
        Copy-Item -LiteralPath $zipOut -Destination $destZip -Force
        Copy-Item -LiteralPath $sumsOut -Destination $destSums -Force
        $check = Assert-PortableBundle $destZip $destSums $Version
        return [ordered]@{ ok = $true; version = $Version; zip = $destZip; sha256_sums = $destSums; sha256 = $check.sha256; file_count = $check.file_count; license_count = $check.license_count }
    } finally {
        Remove-PackTempDir $scratch
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    if ($VerifyOnly) {
        if (-not $ZipPath -or -not $Sha256SumsPath) { throw '-VerifyOnly 需要 -ZipPath 与 -Sha256SumsPath。' }
        $v = if ($ExpectedVersion) { $ExpectedVersion } else { Get-RootProductVersion $PackageRoot }
        $result = Assert-PortableBundle $ZipPath $Sha256SumsPath $v
    } else {
        $dist = if ($DistDir) { $DistDir } else { Join-Path $PackageRoot 'dist' }
        $out = if ($OutDir) { $OutDir } else { Join-Path $PackageRoot 'artifacts\bundle' }
        $result = Invoke-PortablePack $PackageRoot $dist $out $ExpectedVersion $LicenseDir
    }
    Write-Host ($result | ConvertTo-Json -Depth 6)
}
