[CmdletBinding()]
param(
    [switch]$CheckOnly,
    [switch]$SkipOfflineProbe,
    [string]$PkgCacheDir = '',
    [string]$SummaryPath = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$SetupRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$BloodVersionPin = '0.0.28'
$LlvmVersionPin = '23.1.7'
$NodeVersionPin = '24.24.0'
$BloodZipSha256 = '096ab95093b94792736121437f43f5eed7a240d14030196c126db79dd1f6aa0b'
$BloodSumsSha256 = '4aeba791cf32f29ca111e3b9774d04d0cbb91a7f79244fd4e271384c8a890150'
$BloodInstallerSha256 = 'f61a2ef0cac6a53b01fede3aec66e14a67085d99371b6b1c7f7e8d3a12a784af'
$NodeZipSha256 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$LlvmMsiSha256 = 'cd0b22824b56c238f1049d87d62e849469b1cc8e8101b594e1d96d66d12ddbac'
$WebViewBootstrapperUrl = 'https://go.microsoft.com/fwlink/p/?LinkId=2124703'
$VsBuildToolsUrl = 'https://aka.ms/vs/17/release/vs_buildtools.exe'
$WebViewClientId = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'

function Test-LlvmBinDir([string]$Dir) {
    if (-not $Dir -or -not (Test-Path -LiteralPath $Dir -PathType Container)) { return $false }
    foreach ($name in @('clang.exe', 'lld-link.exe', 'llvm-ar.exe', 'llvm-dlltool.exe', 'llvm-readobj.exe')) {
        if (-not (Test-Path -LiteralPath (Join-Path $Dir $name) -PathType Leaf)) { return $false }
    }
    return $true
}

function Find-LlvmBinDirectory([string]$ExplicitDir, [string[]]$CandidateDirs) {
    if ($ExplicitDir) {
        if (-not (Test-LlvmBinDir $ExplicitDir)) {
            throw "LLVM_BIN 目录缺少完整 LLVM 工具集（clang、lld-link、llvm-ar、llvm-dlltool、llvm-readobj）：$ExplicitDir"
        }
        return [IO.Path]::GetFullPath($ExplicitDir).TrimEnd('\')
    }
    foreach ($dir in $CandidateDirs) {
        if ($dir -and (Test-LlvmBinDir $dir)) { return [IO.Path]::GetFullPath($dir).TrimEnd('\') }
    }
    return $null
}

function Get-ClangVersionInfo([string]$ClangPath) {
    if (-not (Test-Path -LiteralPath $ClangPath -PathType Leaf)) { throw "缺少 clang.exe：$ClangPath" }
    $line = (& $ClangPath --version 2>&1 | Select-Object -First 1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $line -notmatch 'clang version (\d+(?:\.\d+){1,2})') {
        throw "无法识别 Clang 版本：$line"
    }
    $version = $Matches[1]
    $major = [int]($version -split '\.')[0]
    if ($major -lt 16) { throw "需要 Clang 16+，当前：$line" }
    return [ordered]@{ version = $version; line = $line }
}

function Assert-FileSha256([string]$Path, [string]$Expected, [string]$Label) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "缺少文件 $Label：$Path" }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
    if ($actual -ne $Expected.ToLowerInvariant()) {
        throw "$Label SHA-256 不匹配：期望 $Expected，实际 $actual"
    }
}

function Assert-MicrosoftSignature([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "缺少安装程序：$Path" }
    $sig = Get-AuthenticodeSignature -LiteralPath $Path
    if ($sig.Status -ne 'Valid' -or -not $sig.SignerCertificate -or $sig.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation[, ]') {
        throw "安装程序签名无效或非微软签发：$Path（Status=$($sig.Status)）"
    }
}

function Invoke-DownloadVerified([string]$Url, [string]$OutFile, [string]$ExpectedSha256 = '') {
    if (-not $Url.StartsWith('https://', [StringComparison]::OrdinalIgnoreCase)) { throw "拒绝非 HTTPS 下载地址：$Url" }
    $parent = Split-Path -Parent $OutFile
    if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    $part = "$OutFile.part"
    Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
    try {
        $prevProgress = $ProgressPreference
        $ProgressPreference = 'SilentlyContinue'
        try {
            Invoke-WebRequest -Uri $Url -OutFile $part -UseBasicParsing -TimeoutSec 900 -ErrorAction Stop
        } finally {
            $ProgressPreference = $prevProgress
        }
        if ($ExpectedSha256) { Assert-FileSha256 $part $ExpectedSha256 $Url }
        Move-Item -LiteralPath $part -Destination $OutFile -Force
    } finally {
        Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
    }
}

function Get-VsInstallPaths([string]$VsWhere) {
    if (-not $VsWhere -or -not (Test-Path -LiteralPath $VsWhere -PathType Leaf)) { return @() }
    $found = @(& $VsWhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) })
    return @($found | Sort-Object -Unique)
}

function Get-SdkLibVersions([string]$SdkLibRoot, [string]$SdkIncludeRoot) {
    $versions = @()
    if (Test-Path -LiteralPath $SdkLibRoot -PathType Container) {
        foreach ($dir in (Get-ChildItem -LiteralPath $SdkLibRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending)) {
            $ok = (Test-Path -LiteralPath (Join-Path $dir.FullName 'um\x64\kernel32.lib') -PathType Leaf) -and
                  (Test-Path -LiteralPath (Join-Path $dir.FullName 'ucrt\x64\ucrt.lib') -PathType Leaf) -and
                  ($SdkIncludeRoot -and (Test-Path -LiteralPath (Join-Path $SdkIncludeRoot "$($dir.Name)\um\windows.h") -PathType Leaf))
            if ($ok) { $versions += $dir.Name }
        }
    }
    return @($versions)
}

function Get-WebView2RuntimeVersion {
    $keys = @(
        "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$WebViewClientId",
        "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$WebViewClientId",
        "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$WebViewClientId"
    )
    foreach ($key in $keys) {
        $item = Get-ItemProperty -LiteralPath $key -Name pv -ErrorAction SilentlyContinue
        $pv = if ($item) { $item.pv } else { $null }
        if ($pv -and $pv -ne '0.0.0.0' -and $pv -match '^\d+\.\d+\.\d+\.\d+$') { return [string]$pv }
    }
    return ''
}

function Get-BloodPackageHashHex([string]$LockPath) {
    if (-not (Test-Path -LiteralPath $LockPath -PathType Leaf)) { throw "缺少 $LockPath" }
    $text = [IO.File]::ReadAllText($LockPath)
    if ($text -notmatch 'hash:\s*"blake3:([0-9a-fA-F]{64})"') { throw "$LockPath 缺少固定 BLAKE3 哈希。" }
    return $Matches[1].ToLowerInvariant()
}

function Test-BloodExecutable([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    $text = (& $Path --version 2>&1 | Out-String).Trim()
    return ($LASTEXITCODE -eq 0 -and $text -match ('^blood ' + [regex]::Escape($BloodVersionPin) + '(\s|$)'))
}

function Resolve-BloodExecutable([string]$ExplicitPath = '') {
    if ($ExplicitPath) {
        if (-not (Test-BloodExecutable $ExplicitPath)) { throw "BLOOD_EXE 指定的 Blood 版本不是 $BloodVersionPin 或不可执行：$ExplicitPath" }
        return [IO.Path]::GetFullPath($ExplicitPath)
    }
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "Blood\toolchains\v$BloodVersionPin\bin\blood.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Blood\bin\blood.exe"),
        (Get-Command blood.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
    )
    foreach ($candidate in $candidates) {
        if (Test-BloodExecutable $candidate) { return [IO.Path]::GetFullPath($candidate) }
    }
    return $null
}

function Remove-VerifiedTempDir([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return }
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if (-not $full.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) { throw "拒绝清理 TEMP 之外的目录：$full" }
    $item = Get-Item -LiteralPath $full -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "拒绝清理重解析点：$full" }
    Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
}

function Install-LlvmToolset([string]$Scratch) {
    $dest = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "Programs\LLVM\$LlvmVersionPin"))
    $expectedDest = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\LLVM')).TrimEnd('\') + '\'
    if (-not $dest.StartsWith($expectedDest, [StringComparison]::OrdinalIgnoreCase)) { throw "LLVM 安装目标路径异常：$dest" }
    if ($null -ne (Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $dest)) {
        throw "LLVM 补装目标路径已存在但未通过完整性/复用检查，拒绝递归删除或覆盖用户目录：$dest。请备份并手工处理后重试，或用 LLVM_BIN 环境变量指定完整 LLVM 目录。"
    }

    $msi = Join-Path $Scratch "LLVM-$LlvmVersionPin-win64.msi"
    Invoke-DownloadVerified "https://github.com/llvm/llvm-project/releases/download/llvmorg-$LlvmVersionPin/LLVM-$LlvmVersionPin-win64.msi" $msi $LlvmMsiSha256
    $extract = Join-Path $Scratch 'extract'
    New-Item -ItemType Directory -Path $extract -Force | Out-Null
    $log = Join-Path $Scratch 'msiexec.log'
    $proc = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/a', $msi, '/qn', "TARGETDIR=$extract", '/L*v', $log) -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
        $tail = if (Test-Path -LiteralPath $log) { (Get-Content -LiteralPath $log -Tail 30 | Out-String).Trim() } else { '' }
        throw "LLVM MSI 解包失败（rc=$($proc.ExitCode)）：$tail"
    }
    $clangFile = Get-ChildItem -LiteralPath $extract -Recurse -Filter 'clang.exe' -File -ErrorAction SilentlyContinue | Where-Object { Test-LlvmBinDir $_.DirectoryName } | Select-Object -First 1
    if (-not $clangFile) { throw 'LLVM MSI 解包后未找到完整工具集 bin 目录。' }
    $srcRoot = Split-Path -Parent $clangFile.DirectoryName
    if (-not (Test-Path -LiteralPath (Join-Path $srcRoot 'lib\clang') -PathType Container)) { throw "LLVM 解包缺少 lib\clang 资源目录：$srcRoot" }
    if ($null -ne (Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue)) {
        throw "LLVM 安装期间目标目录被其他进程创建，拒绝覆盖：$dest"
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
    Copy-Item -LiteralPath $srcRoot -Destination $dest -Recurse -Force
    return (Join-Path $dest 'bin')
}

function Install-BloodToolchain([string]$Scratch) {
    $installer = Join-Path $Scratch 'blood-install.ps1'
    $zipName = "blood-$BloodVersionPin-windows-x86_64.zip"
    $zip = Join-Path $Scratch $zipName
    $sums = Join-Path $Scratch 'SHA256SUMS.txt'
    $base = "https://github.com/anomalyco/blood/releases/download/v$BloodVersionPin"
    Invoke-DownloadVerified "https://raw.githubusercontent.com/anomalyco/blood/v$BloodVersionPin/tools/install/install.ps1" $installer $BloodInstallerSha256
    Invoke-DownloadVerified "$base/$zipName" $zip $BloodZipSha256
    Invoke-DownloadVerified "$base/SHA256SUMS.txt" $sums $BloodSumsSha256
    $installRoot = Join-Path $env:LOCALAPPDATA "Blood\toolchains\v$BloodVersionPin"
    $pwshExe = (Get-Command pwsh -ErrorAction Stop).Source
    # 子进程安装器的所有输出只进本地日志，不能混入函数返回值；退出码立即从 $LASTEXITCODE 读取。
    $installOut = & $pwshExe -NoProfile -File $installer -Version $BloodVersionPin -ArchivePath $zip -ChecksumsPath $sums -ExpectedSha256 $BloodZipSha256 -InstallRoot $installRoot -NoPathUpdate -SkipDoctor 2>&1 | Out-String
    $installExit = $LASTEXITCODE
    if ($installOut) { Write-Host $installOut.TrimEnd() }
    if ($installExit -ne 0) {
        $shortOut = $installOut.Trim()
        if ($shortOut.Length -gt 1500) { $shortOut = $shortOut.Substring(0, 1500) }
        throw "Blood 官方安装器执行失败（rc=$installExit）：$shortOut"
    }
    return (Join-Path $installRoot 'bin\blood.exe')
}

function Install-NodeRuntime([string]$Scratch) {
    $dest = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "Programs\nodejs\node-v$NodeVersionPin-win-x64"))
    if ($null -ne (Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $dest)) {
        throw "Node 补装目标路径已存在但未通过完整性/复用检查，拒绝递归删除或覆盖用户目录：$dest。请备份并手工处理后重试，或用 PATH 指定可用 Node >= 22 目录。"
    }

    $zip = Join-Path $Scratch "node-v$NodeVersionPin-win-x64.zip"
    Invoke-DownloadVerified "https://nodejs.org/dist/v$NodeVersionPin/node-v$NodeVersionPin-win-x64.zip" $zip $NodeZipSha256
    $extract = Join-Path $Scratch 'node-extract'
    Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
    $inner = Join-Path $extract "node-v$NodeVersionPin-win-x64"
    if (-not (Test-Path -LiteralPath (Join-Path $inner 'node.exe') -PathType Leaf)) { throw 'Node ZIP 布局不符合预期。' }
    if ($null -ne (Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue)) {
        throw "Node 安装期间目标目录被其他进程创建，拒绝覆盖：$dest"
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
    Copy-Item -LiteralPath $inner -Destination $dest -Recurse -Force
    return $dest
}

function Invoke-WindowsSetup {
    if ($PSVersionTable.PSVersion.Major -lt 7) { throw '需要 PowerShell 7 (pwsh)。' }
    if (-not $IsWindows) { throw '仅支持 Windows x64。' }
    if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne [Runtime.InteropServices.Architecture]::X64) { throw '仅支持 Windows x64。' }

    $vsWhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $sdkRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'

    $llvmCandidates = @(
        (Join-Path $env:LOCALAPPDATA "Programs\LLVM\$LlvmVersionPin\bin"),
        @(Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\LLVM') -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin' }),
        'C:\Program Files\LLVM\bin'
    )
    foreach ($vsPath in (Get-VsInstallPaths $vsWhere)) {
        $llvmCandidates += Join-Path $vsPath 'VC\Tools\Llvm\x64\bin'
    }
    $pathClang = Get-Command clang.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
    if ($pathClang) { $llvmCandidates += Split-Path -Parent $pathClang }

    $llvmBin = Find-LlvmBinDirectory $env:LLVM_BIN $llvmCandidates
    if (-not $llvmBin) {
        if ($CheckOnly) { throw '缺少完整 LLVM 工具集（clang、lld-link、llvm-ar、llvm-dlltool、llvm-readobj），且 -CheckOnly 禁止安装。' }
        $scratch = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-llvm-setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Path $scratch -Force | Out-Null
        try { $llvmBin = Install-LlvmToolset $scratch } finally { Remove-VerifiedTempDir $scratch }
    }
    $clangInfo = Get-ClangVersionInfo (Join-Path $llvmBin 'clang.exe')
    $env:LLVM_BIN = $llvmBin
    $env:Path = "$llvmBin;$env:Path"
    Write-Host "LLVM：$($clangInfo.version) ($llvmBin)"

    $vsPaths = @(Get-VsInstallPaths $vsWhere)
    $sdkVersions = @(Get-SdkLibVersions (Join-Path $sdkRoot 'Lib') (Join-Path $sdkRoot 'Include'))
    if ($vsPaths.Count -eq 0 -or $sdkVersions.Count -eq 0) {
        if ($CheckOnly) { throw '缺少 MSVC C++ x64 工具集或完整 Windows SDK（UCRT/um x64 库与头文件）。' }
        $scratch = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-vs-setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Path $scratch -Force | Out-Null
        try {
            $vsbt = Join-Path $scratch 'vs_buildtools.exe'
            Invoke-DownloadVerified $VsBuildToolsUrl $vsbt
            Assert-MicrosoftSignature $vsbt
            $vsProc = Start-Process -FilePath $vsbt -ArgumentList @('--quiet', '--wait', '--norestart', '--nocache', '--add', 'Microsoft.VisualStudio.Workload.VCTools', '--includeRecommended') -Wait -PassThru
            if ($vsProc.ExitCode -ne 0) { throw "VS Build Tools 安装失败（rc=$($vsProc.ExitCode)，3010 表示需重启）。" }
        } finally { Remove-VerifiedTempDir $scratch }
        $vsPaths = @(Get-VsInstallPaths $vsWhere)
        $sdkVersions = @(Get-SdkLibVersions (Join-Path $sdkRoot 'Lib') (Join-Path $sdkRoot 'Include'))
        if ($vsPaths.Count -eq 0 -or $sdkVersions.Count -eq 0) { throw '安装后仍缺少 MSVC C++ x64 工具集或 Windows SDK。' }
    }
    Write-Host "MSVC/SDK：VS=$($vsPaths -join '; ') SDK=$($sdkVersions -join ',')"

    $wvVersion = Get-WebView2RuntimeVersion
    if (-not $wvVersion) {
        if ($CheckOnly) { throw '缺少 Microsoft Edge WebView2 Evergreen Runtime。' }
        $scratch = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-wv-setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Path $scratch -Force | Out-Null
        try {
            $installer = Join-Path $scratch 'MicrosoftEdgeWebview2Setup.exe'
            Invoke-DownloadVerified $WebViewBootstrapperUrl $installer
            Assert-MicrosoftSignature $installer
            $wvProc = Start-Process -FilePath $installer -ArgumentList @('/silent', '/install') -Wait -PassThru
            if ($wvProc.ExitCode -ne 0) { throw "WebView2 Runtime 安装失败（rc=$($wvProc.ExitCode)）。" }
        } finally { Remove-VerifiedTempDir $scratch }
        $wvVersion = Get-WebView2RuntimeVersion
        if (-not $wvVersion) { throw 'WebView2 Runtime 安装后仍未在注册表中检测到有效版本。' }
    }
    Write-Host "WebView2 Runtime：$wvVersion"

    $nodeExe = $null
    $npmCmd = $null
    $nodeVersion = ''
    foreach ($candidate in @((Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source), (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node-v$NodeVersionPin-win-x64\node.exe"))) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            $v = (& $candidate --version 2>&1 | Out-String).Trim()
            if ($LASTEXITCODE -eq 0 -and $v -match '^v(\d+)\.\d+\.\d+$' -and [int]$Matches[1] -ge 22) {
                $dir = Split-Path -Parent $candidate
                $npmCandidate = Join-Path $dir 'npm.cmd'
                if (Test-Path -LiteralPath $npmCandidate -PathType Leaf) { $nodeExe = $candidate; $npmCmd = $npmCandidate; $nodeVersion = $v; break }
            }
        }
    }
    if (-not $nodeExe) {
        if ($CheckOnly) { throw '缺少 Node.js >= 22 与 npm.cmd。' }
        $scratch = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-node-setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Path $scratch -Force | Out-Null
        try { $nodeDir = Install-NodeRuntime $scratch } finally { Remove-VerifiedTempDir $scratch }
        $env:Path = "$nodeDir;$env:Path"
        $nodeExe = Join-Path $nodeDir 'node.exe'
        $npmCmd = Join-Path $nodeDir 'npm.cmd'
        $nodeVersion = (& $nodeExe --version 2>&1 | Out-String).Trim()
    } else {
        $nodeDir = Split-Path -Parent $nodeExe
        if (-not ($env:Path -split ';' | Where-Object { $_ -ieq $nodeDir })) { $env:Path = "$nodeDir;$env:Path" }
    }
    & $npmCmd --version 2>&1 | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'npm.cmd 不可执行。' }
    Write-Host "Node：$nodeVersion ($nodeExe)"

    $bloodExe = Resolve-BloodExecutable $env:BLOOD_EXE
    if (-not $bloodExe) {
        if ($CheckOnly) { throw "缺少 Blood $BloodVersionPin 且 -CheckOnly 禁止安装。" }
        $scratch = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-blood-setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Path $scratch -Force | Out-Null
        try { $bloodExe = Install-BloodToolchain $scratch } finally { Remove-VerifiedTempDir $scratch }
        if (-not (Test-BloodExecutable $bloodExe)) { throw "安装后 Blood 版本校验失败：$bloodExe" }
    }
    $bloodExe = [IO.Path]::GetFullPath($bloodExe)
    $env:BLOOD_EXE = $bloodExe
    $env:Path = "$(Split-Path -Parent $bloodExe);$env:Path"
    $env:BLOOD_TOOLCHAIN_AUTO = '0'
    Write-Host "Blood：$((& $bloodExe --version 2>&1 | Out-String).Trim()) ($bloodExe)"

    $lockPath = Join-Path $SetupRoot 'package.lock'
    $hashHex = Get-BloodPackageHashHex $lockPath
    $pkgCache = if ($PkgCacheDir) { $PkgCacheDir } elseif ($env:BLOOD_PKG_CACHE) { $env:BLOOD_PKG_CACHE } else { Join-Path $env:LOCALAPPDATA 'blood\cache\v1\pkgs' }
    $pkgCache = [IO.Path]::GetFullPath($pkgCache)
    $env:BLOOD_PKG_CACHE = $pkgCache
    New-Item -ItemType Directory -Path $pkgCache -Force | Out-Null
    $verifyDir = Join-Path $pkgCache $hashHex
    $fetchMode = 'existing-cache'

    if ($CheckOnly) {
        if (-not (Test-Path -LiteralPath (Join-Path $verifyDir 'package.blood') -PathType Leaf)) {
            throw "离线 verify 包缓存缺失（期望 $verifyDir），请在不加 -CheckOnly 时运行本脚本预热。"
        }
        Push-Location $SetupRoot
        try {
            $env:BLOOD_OFFLINE = '1'
            $checkOut = & $bloodExe pkg fetch --offline 2>&1 | Out-String
            $checkExit = $LASTEXITCODE
        } finally {
            Pop-Location
        }
        if ($checkExit -ne 0) { throw "离线 verify 包缓存 receipt/mirror 校验失败（rc=$checkExit）：$checkOut" }
        $fetchMode = 'offline-verified'
    } else {
        Push-Location $SetupRoot
        try {
            $env:BLOOD_OFFLINE = '1'
            $fetchOut = & $bloodExe pkg fetch --offline 2>&1 | Out-String
            $fetchExit = $LASTEXITCODE
            $fetchMode = 'offline-cache'
            if ($fetchExit -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $verifyDir 'package.blood') -PathType Leaf)) {
                Write-Host '离线包缓存未命中，按 package.lock 固定来源预热 verify 依赖...'
                Remove-Item Env:BLOOD_OFFLINE -ErrorAction SilentlyContinue
                $fetchOut = & $bloodExe pkg fetch 2>&1 | Out-String
                $fetchExit = $LASTEXITCODE
                $fetchMode = 'online-lock'
            }
        } finally {
            $env:BLOOD_OFFLINE = '1'
            Pop-Location
        }
        if ($fetchExit -ne 0) { throw "blood pkg fetch 失败（rc=$fetchExit）：$fetchOut" }
        if (-not (Test-Path -LiteralPath (Join-Path $verifyDir 'package.blood') -PathType Leaf)) { throw "verify 包缓存缺少 $hashHex\package.blood" }
    }
    Write-Host "verify 包缓存就绪：$verifyDir ($fetchMode)"

    $probeResult = 'skipped'
    if (-not $SkipOfflineProbe) {
        $probeCache = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-blood-probe-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        $savedCacheDir = $env:BLOOD_CACHE_DIR
        New-Item -ItemType Directory -Path $probeCache -Force | Out-Null
        $probeOut = ''
        $probeExit = -1
        try {
            $env:BLOOD_CACHE_DIR = $probeCache
            $env:BLOOD_OFFLINE = '1'
            Push-Location $SetupRoot
            try { $probeOut = & $bloodExe test --offline --frozen --list 2>&1 | Out-String; $probeExit = $LASTEXITCODE } finally { Pop-Location }
        } finally {
            if ($null -eq $savedCacheDir) { Remove-Item Env:BLOOD_CACHE_DIR -ErrorAction SilentlyContinue } else { $env:BLOOD_CACHE_DIR = $savedCacheDir }
            Remove-VerifiedTempDir $probeCache
        }
        if ($probeExit -ne 0) {
            $short = if ($probeOut.Length -gt 1500) { $probeOut.Substring(0, 1500) } else { $probeOut }
            throw "离线 verify 依赖冷启动探测失败（全新编译缓存 + BLOOD_OFFLINE=1，rc=$probeExit）：$short"
        }
        $probeResult = 'passed'
        Write-Host '离线 verify 依赖冷启动探测通过（全新 BLOOD_CACHE_DIR + --offline --frozen）。'
    }

    $summary = [ordered]@{
        ok = $true
        check_only = [bool]$CheckOnly
        llvm = [ordered]@{ bin = $llvmBin; version = $clangInfo.version; clang_line = $clangInfo.line }
        msvc = [ordered]@{ vs_paths = $vsPaths }
        windows_sdk = [ordered]@{ versions = $sdkVersions }
        webview2_runtime = $wvVersion
        node = [ordered]@{ exe = $nodeExe; version = $nodeVersion; npm = $npmCmd }
        blood = [ordered]@{ exe = $bloodExe; pkg_cache = $pkgCache; verify_hash = $hashHex; fetch_mode = $fetchMode; offline_probe = $probeResult }
    }
    if ($SummaryPath) {
        $fullSummary = [IO.Path]::GetFullPath($SummaryPath)
        New-Item -ItemType Directory -Path (Split-Path -Parent $fullSummary) -Force | Out-Null
        [IO.File]::WriteAllText($fullSummary, ($summary | ConvertTo-Json -Depth 6) + "`n", [Text.UTF8Encoding]::new($false))
    }
    Write-Host 'Windows 环境准备与检查完成。'
}

if ($MyInvocation.InvocationName -ne '.') {
    Invoke-WindowsSetup -CheckOnly:$CheckOnly -SkipOfflineProbe:$SkipOfflineProbe -PkgCacheDir $PkgCacheDir -SummaryPath $SummaryPath
}
