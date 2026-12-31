[CmdletBinding()]
param(
    [string[]]$ExtraLibDirs = @(),
    [string]$ClangPath = '',
    [string]$LlvmArPath = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# 下载并校验 Argon2 官方参考实现（P-H-C/phc-winner-argon2，tag 20190702），编译 argon2.lib 与 vault.lib。
# 默认编译器优先取 PATH 中的 clang / llvm-ar，未找到时回退 LLVM_BIN 与常见 LLVM 安装目录。
# 产物：
#   native/vendor/argon2/include/argon2.h（及 LICENSE）
#   native/vendor/argon2/x64/argon2.lib
#   native/vendor/vault/vault.lib
# 指定 -ExtraLibDirs vendor,dll/vendor 时，额外把编译好的 vault.lib 与 argon2.lib 一并复制到每个目录。

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$ArgonCommit = '62358ba2123abd17fccf2a108a301d4b52c01a7c'
$ArgonTag = '20190702'
$ArgonZipUrl = "https://github.com/P-H-C/phc-winner-argon2/archive/$ArgonCommit.zip"
$ArgonZipSha256 = '5496b9c72a89dd5b6546963b246ca86dc6c13aab896bb8dee5ad353700ddc7d5'

function Find-ToolExe([string]$Explicit, [string]$Name) {
    if ($Explicit) {
        if (Test-Path -LiteralPath $Explicit -PathType Leaf) { return (Resolve-Path -LiteralPath $Explicit).Path }
        throw "指定的 $Name 不存在：$Explicit"
    }
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) { return $cmd.Source }
    $candidates = @()
    if ($env:LLVM_BIN) { $candidates += (Join-Path $env:LLVM_BIN "$Name.exe") }
    $llvmBase = Join-Path $env:LOCALAPPDATA 'Programs\LLVM'
    if (Test-Path -LiteralPath $llvmBase -PathType Container) {
        $candidates += @(Get-ChildItem -LiteralPath $llvmBase -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "bin\$Name.exe" })
    }
    $candidates += "C:\Program Files\LLVM\bin\$Name.exe"
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return (Resolve-Path -LiteralPath $c).Path }
    }
    throw "找不到 $Name（请放入 PATH 或设置 LLVM_BIN，或用 -ClangPath/-LlvmArPath 指定）。"
}

$clang = Find-ToolExe $ClangPath 'clang'
$llvmAr = Find-ToolExe $LlvmArPath 'llvm-ar'

function Reset-CoffTimestamp([string]$ObjPath) {
    # clang 默认把当前 Unix 时间写入 COFF 头偏移 4 的 TimeDateStamp；清零该元数据以保证字节级可复现。
    $bytes = [IO.File]::ReadAllBytes($ObjPath)
    if ($bytes.Length -lt 20) { throw "COFF 对象文件过小异常：$ObjPath" }
    $bytes[4] = 0; $bytes[5] = 0; $bytes[6] = 0; $bytes[7] = 0
    [IO.File]::WriteAllBytes($ObjPath, $bytes)
}

$rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
$rootPrefix = $rootFull + '\'
$extraResolved = [System.Collections.Generic.List[string]]::new()
$expandedDirs = @($ExtraLibDirs | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_.Length -gt 0 })
foreach ($d in $expandedDirs) {
    if ([string]::IsNullOrWhiteSpace($d)) { throw 'ExtraLibDirs 包含空目录项。' }
    $candidate = if ([IO.Path]::IsPathRooted($d)) { $d } else { Join-Path $rootFull $d }
    $full = [IO.Path]::GetFullPath($candidate).TrimEnd('\')
    if (-not $full.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase) -or $full -ieq $rootFull) {
        throw "ExtraLibDirs 目录必须位于仓库内部子目录：$d"
    }
    if (Test-Path -LiteralPath $full) {
        if (((Get-Item -LiteralPath $full -Force).Attributes) -band [IO.FileAttributes]::ReparsePoint) {
            throw "ExtraLibDirs 拒绝重解析点目录：$full"
        }
    }
    $extraResolved.Add($full)
}

$tempBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$workDir = Join-Path $tempBase ('mylifeos-vault-deps-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workDir -Force | Out-Null

try {
    $zipPath = Join-Path $workDir 'argon2.zip'
    $prevProgress = $ProgressPreference
    try {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -Uri $ArgonZipUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 300
    } finally {
        $ProgressPreference = $prevProgress
    }
    $zipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()
    if ($zipHash -cne $ArgonZipSha256.ToLowerInvariant()) {
        throw "Argon2 源码包 SHA-256 不匹配（拒绝解压编译）：期望 $ArgonZipSha256，实际 $zipHash"
    }

    $extractDir = Join-Path $workDir 'extract'
    New-Item -ItemType Directory -Path $extractDir -Force | Out-Null
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force
    $roots = @(Get-ChildItem -LiteralPath $extractDir -Directory -Force)
    if ($roots.Count -ne 1) { throw 'Argon2 源码包目录结构异常。' }
    $argonSrc = $roots[0].FullName

    $includeOut = Join-Path $rootFull 'native\vendor\argon2\include'
    $argonLibOutDir = Join-Path $rootFull 'native\vendor\argon2\x64'
    $vaultLibOutDir = Join-Path $rootFull 'native\vendor\vault'
    New-Item -ItemType Directory -Path $includeOut, $argonLibOutDir, $vaultLibOutDir -Force | Out-Null

    $cIncludes = @("-I$($argonSrc)\include", "-I$($argonSrc)\src")
    $commonFlags = @('-O2', '-std=c11', '-DA2_VISCTL=1', '-D_CRT_SECURE_NO_WARNINGS')
    $argonSources = @(
        'src\argon2.c', 'src\core.c', 'src\blake2\blake2b.c',
        'src\encoding.c', 'src\ref.c', 'src\thread.c'
    )
    $argonObjs = [System.Collections.Generic.List[string]]::new()
    $idx = 0
    foreach ($relSrc in $argonSources) {
        $srcFull = Join-Path $argonSrc $relSrc
        $obj = Join-Path $workDir ("argon2_$idx.obj")
        $idx++
        & $clang @commonFlags @cIncludes -c $srcFull -o $obj
        if ($LASTEXITCODE -ne 0) { throw "编译 Argon2 失败：$relSrc (rc=$LASTEXITCODE)" }
        Reset-CoffTimestamp $obj
        $argonObjs.Add($obj)
    }

    $argonLib = Join-Path $workDir 'argon2.lib'
    & $llvmAr rcsD $argonLib @argonObjs
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $argonLib -PathType Leaf)) {
        throw "生成 argon2.lib 失败 (rc=$LASTEXITCODE)。"
    }

    Copy-Item -LiteralPath (Join-Path $argonSrc 'include\argon2.h') -Destination (Join-Path $includeOut 'argon2.h') -Force
    Copy-Item -LiteralPath (Join-Path $argonSrc 'LICENSE') -Destination (Join-Path $rootFull 'native\vendor\argon2\LICENSE') -Force

    $vaultObj = Join-Path $workDir 'vault.obj'
    $vaultFlags = @('-O2', '-std=c11', '-Wall', '-Wextra', '-Werror', '-D_CRT_SECURE_NO_WARNINGS',
                    "-I$rootFull\native", "-I$includeOut")
    & $clang @vaultFlags -c (Join-Path $rootFull 'native\vault.c') -o $vaultObj
    if ($LASTEXITCODE -ne 0) { throw "编译 vault.c 失败 (rc=$LASTEXITCODE)。" }
    Reset-CoffTimestamp $vaultObj
    $vaultLib = Join-Path $workDir 'vault.lib'
    & $llvmAr rcsD $vaultLib $vaultObj
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $vaultLib -PathType Leaf)) {
        throw "生成 vault.lib 失败 (rc=$LASTEXITCODE)。"
    }

    Copy-Item -LiteralPath $argonLib -Destination (Join-Path $argonLibOutDir 'argon2.lib') -Force
    Copy-Item -LiteralPath $vaultLib -Destination (Join-Path $vaultLibOutDir 'vault.lib') -Force

    $outputs = [System.Collections.Generic.List[object]]::new()
    $outputs.Add([ordered]@{ path = (Join-Path $argonLibOutDir 'argon2.lib'); sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $argonLibOutDir 'argon2.lib')).Hash.ToLowerInvariant() })
    $outputs.Add([ordered]@{ path = (Join-Path $vaultLibOutDir 'vault.lib'); sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $vaultLibOutDir 'vault.lib')).Hash.ToLowerInvariant() })
    foreach ($dir in $extraResolved) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        if (((Get-Item -LiteralPath $dir -Force).Attributes) -band [IO.FileAttributes]::ReparsePoint) {
            throw "ExtraLibDirs 拒绝重解析点目录：$dir"
        }
        $dstArgon = Join-Path $dir 'argon2.lib'
        $dstVault = Join-Path $dir 'vault.lib'
        Copy-Item -LiteralPath $argonLib -Destination $dstArgon -Force
        Copy-Item -LiteralPath $vaultLib -Destination $dstVault -Force
        $outputs.Add([ordered]@{ path = $dstArgon; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $dstArgon).Hash.ToLowerInvariant() })
        $outputs.Add([ordered]@{ path = $dstVault; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $dstVault).Hash.ToLowerInvariant() })
    }

    Write-Host "Argon2 $ArgonTag ($ArgonCommit) 依赖与 vault.lib 构建完成（clang: $clang）："
    foreach ($o in $outputs) { Write-Host ("  {0}  {1}" -f $o.sha256, $o.path) }
} finally {
    $fullWork = [IO.Path]::GetFullPath($workDir).TrimEnd('\')
    if ($fullWork.StartsWith($tempBase + '\', [StringComparison]::OrdinalIgnoreCase) -and
        (Split-Path -Leaf $fullWork) -like 'mylifeos-vault-deps-*') {
        Remove-Item -LiteralPath $fullWork -Recurse -Force -ErrorAction SilentlyContinue
    }
}
