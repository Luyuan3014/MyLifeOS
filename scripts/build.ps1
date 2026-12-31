param(
    [switch]$SkipUiInstall,
    [switch]$SkipBloodChecks
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LlvmVersion = '23.1.7'
$BloodVersion = '0.0.28'
function Get-BloodPackageVersion([string]$Package) {
    $text = Get-Content -LiteralPath (Join-Path $Root $Package) -Raw -Encoding utf8
    if ($text -notmatch '(?m)^\s*version:\s*"(\d+\.\d+\.\d+)"\s*$') {
        throw "$Package 缺少有效的产品版本号。"
    }
    $Matches[1]
}

$ProductVersion = Get-BloodPackageVersion 'package.blood'
foreach ($package in 'native/package.blood', 'dll/package.blood') {
    if ((Get-BloodPackageVersion $package) -ne $ProductVersion) {
        throw "$package 的版本必须与根包 $ProductVersion 一致。"
    }
}
$uiPackage = Get-Content -LiteralPath (Join-Path $Root 'ui/package.json') -Raw -Encoding utf8 | ConvertFrom-Json
$uiLock = Get-Content -LiteralPath (Join-Path $Root 'ui/package-lock.json') -Raw -Encoding utf8 | ConvertFrom-Json -AsHashtable
if ($uiPackage.version -ne $ProductVersion -or $uiLock.version -ne $ProductVersion -or $uiLock.packages[''].version -ne $ProductVersion) {
    throw "前端及锁文件版本必须与根包 $ProductVersion 一致。"
}
$WebViewVersion = '1.0.4443.33'
$NupkgHash = 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'
$HeaderHash = '730FA7BF0C90F0F3CAEBFF4A2FD3827AFA894C67BBC8FE06FFFF0037183C9198'
$LoaderHash = '4CCDAB92261FFBA6CE6B83E00F73C8C7AB531385C9B2D7B5A6EF9FBC2D1C3AB4'
$NupkgName = "microsoft.web.webview2.$WebViewVersion.nupkg"
$NupkgUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WebViewVersion/$NupkgName"
$CacheRoot = if ($env:MYLIFEOS_WEBVIEW2_CACHE) { $env:MYLIFEOS_WEBVIEW2_CACHE } else { Join-Path $env:LOCALAPPDATA 'MyLifeOS\cache\webview2' }

function Assert-Hash([string]$Path, [string]$Expected, [string]$Label) {
    if (-not (Test-Path -LiteralPath $Path)) { throw "缺少 $Label：$Path" }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToUpperInvariant()
    if ($actual -ne $Expected.ToUpperInvariant()) {
        throw "$Label SHA-256 不匹配：期望 $Expected，实际 $actual。构建已停止。"
    }
}

function Find-Tool([string]$Name) {
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $null
}

function Resolve-LlvmTools {
    $required = @('clang', 'lld-link', 'llvm-ar', 'llvm-dlltool', 'llvm-readobj')
    $missing = @($required | Where-Object { -not (Find-Tool $_) })
    if ($missing.Count -gt 0) {
        $probe = @()
        if ($env:LLVM_BIN) { $probe += $env:LLVM_BIN }
        $probe += (Join-Path $env:LOCALAPPDATA "Programs\LLVM\$LlvmVersion\bin")
        $llvmBase = Join-Path $env:LOCALAPPDATA 'Programs\LLVM'
        if (Test-Path -LiteralPath $llvmBase) {
            $probe += @(Get-ChildItem -LiteralPath $llvmBase -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin' })
        }
        $probe += 'C:\Program Files\LLVM\bin'
        foreach ($dir in $probe) {
            if (-not (Test-Path -LiteralPath (Join-Path $dir 'clang.exe'))) { continue }
            $env:Path = "$dir;$env:Path"
            $missing = @($required | Where-Object { -not (Find-Tool $_) })
            if ($missing.Count -eq 0) { break }
        }
    }
    if ($missing.Count -gt 0) {
        throw "缺少 LLVM 工具：$($missing -join ', ')。请安装 Clang 16+ 并将 LLVM bin 加入 PATH，或设置 LLVM_BIN 指向工具目录。"
    }
    return [ordered]@{
        clang = (Find-Tool 'clang')
        lld = (Find-Tool 'lld-link')
        ar = (Find-Tool 'llvm-ar')
        dlltool = (Find-Tool 'llvm-dlltool')
        readobj = (Find-Tool 'llvm-readobj')
    }
}

function Prepare-WebViewSdk {
    $sdk = Join-Path $CacheRoot $WebViewVersion
    New-Item -ItemType Directory -Path $sdk -Force | Out-Null
    $nupkg = Join-Path $sdk $NupkgName
    if (-not (Test-Path -LiteralPath $nupkg)) {
        Write-Host "WebView2 SDK 缓存为空，从 NuGet 准备：$NupkgUrl"
        try {
            Invoke-WebRequest -Uri $NupkgUrl -OutFile $nupkg -ErrorAction Stop
        } catch {
            throw "下载 WebView2 SDK 失败：$($_.Exception.Message)"
        }
    }
    Assert-Hash $nupkg $NupkgHash 'WebView2 nupkg'
    $header = Join-Path $sdk 'build\native\include\WebView2.h'
    $loader = Join-Path $sdk 'build\native\x64\WebView2LoaderStatic.lib'
    if (-not (Test-Path -LiteralPath $header) -or -not (Test-Path -LiteralPath $loader)) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [System.IO.Compression.ZipFile]::OpenRead($nupkg)
        try {
            $entries = @{
                'build/native/include/WebView2.h' = $header
                'build/native/x64/WebView2LoaderStatic.lib' = $loader
            }
            foreach ($entryName in $entries.Keys) {
                $dest = $entries[$entryName]
                if (Test-Path -LiteralPath $dest) { continue }
                $entry = $zip.GetEntry($entryName)
                if (-not $entry) { throw "WebView2 nupkg 缺少条目：$entryName" }
                New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
            }
        } finally {
            $zip.Dispose()
        }
    }
    Assert-Hash $header $HeaderHash 'WebView2.h'
    Assert-Hash $loader $LoaderHash 'WebView2LoaderStatic.lib'
    return [ordered]@{ header = $header; loader = $loader }
}

function Assert-RepoPath([string]$Path, [string]$Label) {
    $rootFull = [System.IO.Path]::GetFullPath($Root).TrimEnd('\')
    $full = [System.IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ($full -ieq $rootFull -or -not $full.StartsWith($rootFull + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "$Label 路径不在仓库目录内：$full"
    }
    return $full
}

function Reset-RepoDir([string]$Path, [string]$Label) {
    $full = Assert-RepoPath $Path $Label
    if (Test-Path -LiteralPath $full) {
        $item = Get-Item -LiteralPath $full -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "$Label 是重解析点，拒绝清理：$full"
        }
        $resolved = (Resolve-Path -LiteralPath $full).Path.TrimEnd('\')
        if ($resolved -ine $full) { throw "$Label 解析路径不一致：$resolved" }
        Remove-Item -LiteralPath $full -Recurse -Force
    }
    New-Item -ItemType Directory -Path $full -Force | Out-Null
    return $full
}

if ($PSVersionTable.PSVersion.Major -lt 7) { throw '需要 PowerShell 7 (pwsh)。' }
$node = Find-Tool 'node'
if (-not $node) { throw '缺少 node，请安装 Node.js 和 npm。' }
$npm = Find-Tool 'npm'
if (-not $npm) { throw '缺少 npm，请安装 Node.js 和 npm。' }

$tools = Resolve-LlvmTools
$clang = $tools.clang
$clangVersionLine = (& $clang --version 2>&1 | Select-Object -First 1 | Out-String).Trim()
if ($clangVersionLine -match 'clang version (\d+)\.') {
    if ([int]$Matches[1] -lt 16) { throw "需要 Clang 16+，当前：$clangVersionLine" }
} else {
    throw "无法识别 Clang 版本：$clangVersionLine"
}
$clangVersionNumber = if ($clangVersionLine -match 'clang version (\d+(?:\.\d+){1,2})') { $Matches[1] } else { '' }
if ($clangVersionLine -notmatch [regex]::Escape($LlvmVersion)) {
    Write-Warning "Clang 版本未匹配已测试的 $LlvmVersion：$clangVersionLine"
}

$bloodExe = if ($env:BLOOD_EXE) { $env:BLOOD_EXE } else { Join-Path $env:LOCALAPPDATA "Blood\toolchains\v$BloodVersion\bin\blood.exe" }
if (-not (Test-Path -LiteralPath $bloodExe)) {
    throw "缺少 Blood $BloodVersion：$bloodExe（请按 Phase 0 文档并排安装）"
}
$bloodVersionText = (& $bloodExe --version 2>&1 | Out-String).Trim()
if ($bloodVersionText -notmatch ("^blood " + [regex]::Escape($BloodVersion) + "(\s|$)")) {
    throw "Blood 版本不是 $BloodVersion：$bloodVersionText"
}
$env:Path = "$(Split-Path -Parent $bloodExe);$env:Path"
$env:BLOOD_TOOLCHAIN_AUTO = '0'
$env:BLOOD_OFFLINE = '1'

$sdk = Prepare-WebViewSdk

$rootFull = [System.IO.Path]::GetFullPath($Root).TrimEnd('\')
$distExpected = [System.IO.Path]::GetFullPath((Join-Path $Root 'dist')).TrimEnd('\')
if ([IO.Path]::GetDirectoryName($distExpected) -ine $rootFull -or [IO.Path]::GetFileName($distExpected) -ine 'dist') {
    throw "发布目录路径校验失败：$distExpected"
}
$dist = Reset-RepoDir $distExpected '发布目录'
$vendor = Reset-RepoDir (Join-Path $Root 'vendor') '构建库目录'
$dllVendor = Reset-RepoDir (Join-Path $Root 'dll\vendor') '核心链接库目录'
$nativeVendor = Reset-RepoDir (Join-Path $Root 'native\vendor\webview2') 'WebView2 构建输入目录'
New-Item -ItemType Directory -Path (Join-Path $nativeVendor 'include'), (Join-Path $nativeVendor 'x64') -Force | Out-Null
Copy-Item -LiteralPath $sdk.header -Destination (Join-Path $nativeVendor 'include\WebView2.h') -Force
Copy-Item -LiteralPath $sdk.loader -Destination (Join-Path $nativeVendor 'x64\WebView2LoaderStatic.lib') -Force

$setupVaultDeps = Join-Path $Root 'scripts\setup-vault-deps.ps1'
if (-not (Test-Path -LiteralPath $setupVaultDeps -PathType Leaf)) {
    throw "缺少加密库依赖脚本：$setupVaultDeps"
}
Push-Location $Root
try {
    $global:LASTEXITCODE = 0
    & $setupVaultDeps -ExtraLibDirs vendor,dll/vendor
    if ($LASTEXITCODE -ne 0) { throw "setup-vault-deps.ps1 执行失败（rc=$LASTEXITCODE）。" }
} finally {
    Pop-Location
}
foreach ($vaultLib in @('vendor\vault.lib', 'vendor\argon2.lib', 'dll\vendor\vault.lib', 'dll\vendor\argon2.lib')) {
    if (-not (Test-Path -LiteralPath (Join-Path $Root $vaultLib) -PathType Leaf)) {
        throw "setup-vault-deps.ps1 未生成预期静态库：$vaultLib"
    }
}

$publishObj = Join-Path $vendor 'publish.obj'
$publishLib = Join-Path $vendor 'publish.lib'
& $clang -O2 -std=c11 -DMYLIFEOS_PUBLISH_ONLY -c (Join-Path $Root 'native\webview_host.c') -o $publishObj
if ($LASTEXITCODE -ne 0) { throw '发布原语编译失败。' }
& $tools.ar rcs $publishLib $publishObj
if ($LASTEXITCODE -ne 0) { throw 'publish.lib 生成失败。' }
Copy-Item -LiteralPath $publishLib -Destination (Join-Path $dllVendor 'publish.lib') -Force

$hostDef = @"
LIBRARY MyLifeOS.exe
EXPORTS
    mylifeos_host_respond
    mylifeos_host_choose_folder
    mylifeos_host_confirm_create
    mylifeos_host_save_file
    mylifeos_host_choose_dir
    mylifeos_host_confirm_warning
    mylifeos_host_password_prompt
    mylifeos_host_unlock_prompt
    mylifeos_host_show_recovery
"@
$hostDefPath = Join-Path $dllVendor 'host.def'
[System.IO.File]::WriteAllText($hostDefPath, $hostDef + "`n", [System.Text.UTF8Encoding]::new($false))
& $tools.dlltool -m i386:x86-64 -d $hostDefPath -l (Join-Path $dllVendor 'host.lib')
if ($LASTEXITCODE -ne 0) { throw 'host.lib 生成失败。' }

$stage = Join-Path $env:TEMP ("mylifeos-build-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $stage -Force | Out-Null
Push-Location $Root
try {
    if (-not $SkipUiInstall) {
        & $npm --prefix ui ci --ignore-scripts
        if ($LASTEXITCODE -ne 0) { throw 'npm ci 失败。' }
    }
    & $npm --prefix ui run build
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }
    $uiNames = @(Get-ChildItem -LiteralPath (Join-Path $Root 'ui\dist') -File | ForEach-Object { $_.Name } | Sort-Object)
    if (($uiNames -join ',') -ne 'app.js,index.html,style.css') {
        throw "前端产物包含非预期文件：$($uiNames -join ', ')"
    }

    if (-not $SkipBloodChecks) {
        & $bloodExe check --offline
        if ($LASTEXITCODE -ne 0) { throw 'blood check 失败。' }
        & $bloodExe test --offline
        if ($LASTEXITCODE -ne 0) { throw 'blood test 失败。' }
    }

    & $bloodExe build mylifeos_host.main --release --offline -o (Join-Path $dist 'MyLifeOS.exe')
    if ($LASTEXITCODE -ne 0) { throw 'MyLifeOS.exe 构建失败。' }
    & $bloodExe build mylifeos_core_dll --release --emit cdylib --rt-prefix mylifeos --emit-header (Join-Path $stage 'core.h') --offline -o (Join-Path $stage 'webview_core.dll')
    if ($LASTEXITCODE -ne 0) { throw 'webview_core.dll 构建失败。' }
    Copy-Item -LiteralPath (Join-Path $stage 'webview_core.dll') -Destination (Join-Path $dist 'webview_core.dll') -Force
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}

Copy-Item -LiteralPath (Join-Path $Root '档案格式.md') -Destination (Join-Path $dist '档案格式.md') -Force
$uiDist = Join-Path $dist 'ui\dist'
New-Item -ItemType Directory -Path $uiDist -Force | Out-Null
foreach ($name in @('index.html', 'style.css', 'app.js')) {
    Copy-Item -LiteralPath (Join-Path $Root "ui\dist\$name") -Destination (Join-Path $uiDist $name) -Force
}

$headers = & $tools.readobj --file-headers (Join-Path $dist 'MyLifeOS.exe') 2>&1 | Out-String
if ($headers -notmatch 'IMAGE_SUBSYSTEM_WINDOWS_GUI') { throw 'MyLifeOS.exe 不是 Windows GUI 子系统。' }
$vi = (Get-Item -LiteralPath (Join-Path $dist 'MyLifeOS.exe')).VersionInfo
if ($vi.ProductName -ne 'MyLifeOS' -or $vi.FileDescription -ne 'MyLifeOS 本地私人档案' -or $vi.ProductVersion -ne $ProductVersion -or $vi.FileVersion -ne $ProductVersion) {
    throw "PE 版本信息不匹配：ProductName=$($vi.ProductName) FileDescription=$($vi.FileDescription) ProductVersion=$($vi.ProductVersion)"
}

$expected = @('MyLifeOS.exe', 'webview_core.dll', '档案格式.md', 'ui\dist\index.html', 'ui\dist\style.css', 'ui\dist\app.js')
$actual = @(Get-ChildItem -LiteralPath $dist -Recurse -File | ForEach-Object { $_.FullName.Substring($dist.Length).TrimStart('\') } | Sort-Object)
if (($actual -join '|') -ne (($expected | Sort-Object) -join '|')) {
    throw "发布目录文件不符合预期：$($actual -join ', ')"
}

$files = foreach ($rel in $expected) {
    $full = Join-Path $dist $rel
    $item = Get-Item -LiteralPath $full
    [ordered]@{ path = ($rel -replace '\\', '/'); size = $item.Length; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $full).Hash.ToLowerInvariant() }
}
$manifest = [ordered]@{
    product = 'MyLifeOS'
    version = $ProductVersion
    toolchain = [ordered]@{ blood = $BloodVersion; llvm = $clangVersionNumber; clang = $clangVersionLine }
    webview2 = [ordered]@{ version = $WebViewVersion; nupkgSha256 = $NupkgHash.ToLowerInvariant(); headerSha256 = $HeaderHash.ToLowerInvariant(); loaderSha256 = $LoaderHash.ToLowerInvariant() }
    files = @($files)
}
$manifestPath = Join-Path $dist 'manifest.json'
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 6) + "`n", [System.Text.UTF8Encoding]::new($false))

Write-Host '构建完成：'
foreach ($entry in $files) { Write-Host ("  {0}  {1}  {2}" -f $entry.sha256, $entry.size, $entry.path) }
Write-Host ("  manifest.json  {0}" -f (Get-FileHash -Algorithm SHA256 -LiteralPath $manifestPath).Hash.ToLowerInvariant())
