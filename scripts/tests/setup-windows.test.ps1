[CmdletBinding()]
param([switch]$Integration)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot '..\setup-windows.ps1')

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw "断言失败：$Message" }
}

function Assert-Throws([scriptblock]$Action, [string]$ExpectedPattern, [string]$Label) {
    $threw = $false
    try { & $Action | Out-Null } catch { $threw = $true; $msg = $_.Exception.Message }
    Assert-True $threw "$Label 应当失败"
    if ($ExpectedPattern) { Assert-True ($msg -match $ExpectedPattern) "$Label 错误信息应匹配 $ExpectedPattern，实际：$msg" }
}

$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
$work = Join-Path $tempRoot ('mylifeos-setup-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
    $binA = Join-Path $work 'binA'
    New-Item -ItemType Directory -Path $binA -Force | Out-Null
    foreach ($name in @('clang.exe', 'lld-link.exe', 'llvm-ar.exe', 'llvm-dlltool.exe')) {
        [IO.File]::WriteAllText((Join-Path $binA $name), '')
    }
    Assert-True (-not (Test-LlvmBinDir $binA)) '缺 llvm-readobj 时不能视为完整 LLVM'
    Assert-True ($null -eq (Find-LlvmBinDirectory '' @($binA))) '不完整候选目录应返回 null'
    Assert-Throws { Find-LlvmBinDirectory $binA @() } 'LLVM_BIN' '显式 LLVM_BIN 不完整'
    [IO.File]::WriteAllText((Join-Path $binA 'llvm-readobj.exe'), '')
    Assert-True (Test-LlvmBinDir $binA) '补齐五个工具后应通过'
    Assert-True ((Find-LlvmBinDirectory '' @($binA)) -eq $binA) '应选择完整 LLVM 目录'

    $hashFile = Join-Path $work 'hash.txt'
    [IO.File]::WriteAllText($hashFile, 'mylifeos-ci-test', [Text.UTF8Encoding]::new($false))
    $known = (Get-FileHash -Algorithm SHA256 -LiteralPath $hashFile).Hash.ToLowerInvariant()
    Assert-FileSha256 $hashFile $known 'fixture'
    Assert-Throws { Assert-FileSha256 $hashFile ('0' * 64) 'fixture' } 'SHA-256 不匹配' '错误哈希必须拒绝'

    $libRoot = Join-Path $work 'Lib'
    $incRoot = Join-Path $work 'Include'
    foreach ($v in '10.0.22621.0', '10.0.1.0') {
        New-Item -ItemType Directory -Path (Join-Path $libRoot "$v\um\x64"), (Join-Path $libRoot "$v\ucrt\x64"), (Join-Path $incRoot "$v\um") -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $libRoot "$v\um\x64\kernel32.lib"), '')
        [IO.File]::WriteAllText((Join-Path $libRoot "$v\ucrt\x64\ucrt.lib"), '')
        [IO.File]::WriteAllText((Join-Path $incRoot "$v\um\windows.h"), '')
    }
    Remove-Item -LiteralPath (Join-Path $libRoot '10.0.1.0\ucrt\x64\ucrt.lib') -Force
    $sdks = @(Get-SdkLibVersions $libRoot $incRoot)
    Assert-True ($sdks.Count -eq 1 -and $sdks[0] -eq '10.0.22621.0') "SDK 过滤错误：$($sdks -join ',')"

    $lockCopy = Join-Path $work 'package.lock'
    Copy-Item -LiteralPath (Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path 'package.lock') -Destination $lockCopy
    $hashHex = Get-BloodPackageHashHex $lockCopy
    Assert-True ($hashHex -match '^[0-9a-f]{64}$') 'BLAKE3 哈希格式'
    [IO.File]::WriteAllText($lockCopy, 'Lock { deps: [] }')
    Assert-Throws { Get-BloodPackageHashHex $lockCopy } 'BLAKE3' '缺失锁哈希必须失败'

    $fakeBlood = Join-Path $work 'blood.exe'
    $clang = Find-LlvmBinDirectory $null @((Join-Path $env:LOCALAPPDATA 'Programs\LLVM\23.1.7\bin'))
    $cSrc = Join-Path $work 'fake_blood.c'
    [IO.File]::WriteAllText($cSrc, '#include <stdio.h>' + "`n" + 'int main(void){puts("blood 0.0.25");return 0;}', [Text.UTF8Encoding]::new($false))
    $ccOut = & (Join-Path $clang 'clang.exe') -std=c11 $cSrc -o $fakeBlood 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { Write-Host $ccOut }
    Assert-True ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $fakeBlood)) '编译假 blood.exe'
    Assert-True (-not (Test-BloodExecutable $fakeBlood)) '错误版本 blood 必须被拒绝'
    Assert-Throws { Resolve-BloodExecutable $fakeBlood } '0.0.26' '显式 BLOOD_EXE 版本不符'

    $setupPath = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path 'scripts\setup-windows.ps1'
    $summaryPath = Join-Path $work 'summary.json'
    $pwshExe = (Get-Command pwsh -ErrorAction Stop).Source
    $emptyPkgs = Join-Path $work 'empty-pkgs'
    & $pwshExe -NoProfile -File $setupPath -CheckOnly -PkgCacheDir $emptyPkgs -SummaryPath $summaryPath | Out-Host
    Assert-True ($LASTEXITCODE -ne 0) '空包缓存下 -CheckOnly 必须非零退出'

    if ($Integration) {
        $coldPkgs = Join-Path $work 'cold-pkgs'
        & $pwshExe -NoProfile -File $setupPath -PkgCacheDir $coldPkgs -SummaryPath $summaryPath | Out-Host
        Assert-True ($LASTEXITCODE -eq 0) '空包缓存完整冷启动准备应退出 0'
        $coldSummary = Get-Content -LiteralPath $summaryPath -Raw -Encoding utf8 | ConvertFrom-Json
        Assert-True ($coldSummary.blood.fetch_mode -eq 'online-lock' -and $coldSummary.blood.offline_probe -eq 'passed') '冷启动应先在线预热再离线探测通过'
    }

    & $pwshExe -NoProfile -File $setupPath -CheckOnly -SummaryPath $summaryPath | Out-Host
    Assert-True ($LASTEXITCODE -eq 0) '本机已装工具链 -CheckOnly 应退出 0'
    $summary = Get-Content -LiteralPath $summaryPath -Raw -Encoding utf8 | ConvertFrom-Json
    Assert-True ($summary.ok -and $summary.webview2_runtime -and $summary.windows_sdk.versions.Count -gt 0) '摘要字段完整'

    # 回归：官方安装器 stdout/Host/对象输出不能混入 Install-BloodToolchain 返回路径，且退出码必须保留。
    $script:DownloadCalls = 0
    function Invoke-DownloadVerified([string]$Url, [string]$OutFile, [string]$ExpectedSha256 = '') {
        $script:DownloadCalls++
        if ($Url.EndsWith('install.ps1')) {
            $fakeLines = @(
                'param([string]$Version, [string]$ArchivePath, [string]$ChecksumsPath, [string]$ExpectedSha256, [string]$InstallRoot, [switch]$NoPathUpdate, [switch]$SkipDoctor)',
                'if ($Version -ne "0.0.26" -or -not $NoPathUpdate -or $ExpectedSha256.Length -ne 64) { [Console]::Error.WriteLine("bad args"); exit 7 }',
                'Write-Output "Verified SHA-256 (blood zip)"',
                'Write-Host "Staged smoke check passed: blood 0.0.26"',
                '[pscustomobject]@{ note = "installer pipeline object" }',
                'if ($env:MYLIFEOS_TEST_INSTALL_MODE -eq "fail23") { [Console]::Out.WriteLine("installer failed mid-way"); exit 23 }',
                'New-Item -ItemType Directory -Path (Join-Path $InstallRoot "bin") -Force | Out-Null',
                '[IO.File]::WriteAllText((Join-Path $InstallRoot "bin\blood.exe"), "MZ-stub")',
                'Write-Output ("Blood installed to: " + $InstallRoot)'
            )
            [IO.File]::WriteAllText($OutFile, ($fakeLines -join "`n"), [Text.UTF8Encoding]::new($false))
        } else {
            [IO.File]::WriteAllText($OutFile, 'dummy-download-stub', [Text.UTF8Encoding]::new($false))
        }
    }
    $savedLad = $env:LOCALAPPDATA
    $savedInstallMode = $env:MYLIFEOS_TEST_INSTALL_MODE
    try {
        $env:LOCALAPPDATA = Join-Path $work 'fake-localappdata'
        $env:MYLIFEOS_TEST_INSTALL_MODE = 'ok'
        $scratch1 = Join-Path $work 'blood-scratch-ok'
        New-Item -ItemType Directory -Path $scratch1 -Force | Out-Null
        $out1 = Install-BloodToolchain $scratch1
        $expectedBloodPath = Join-Path $env:LOCALAPPDATA 'Blood\toolchains\v0.0.26\bin\blood.exe'
        Assert-True ($out1 -is [string] -and $out1 -ceq $expectedBloodPath) "返回值必须是单个安装路径字符串（不得混入 stdout/Host/对象），实际：$($out1 -join ' | ')"
        Assert-True (Test-Path -LiteralPath $expectedBloodPath -PathType Leaf) '假安装器已在隔离目录产出目标文件'

        $env:MYLIFEOS_TEST_INSTALL_MODE = 'fail23'
        $scratch2 = Join-Path $work 'blood-scratch-fail'
        New-Item -ItemType Directory -Path $scratch2 -Force | Out-Null
        Assert-Throws { Install-BloodToolchain $scratch2 | Out-Null } 'rc=23[\s\S]+installer failed mid-way' '安装器非零退出码必须保留并在错误中包含输出'
    } finally {
        if ($null -eq $savedLad) { Remove-Item Env:LOCALAPPDATA -ErrorAction SilentlyContinue } else { $env:LOCALAPPDATA = $savedLad }
        if ($null -eq $savedInstallMode) { Remove-Item Env:MYLIFEOS_TEST_INSTALL_MODE -ErrorAction SilentlyContinue } else { $env:MYLIFEOS_TEST_INSTALL_MODE = $savedInstallMode }
    }

    # 回归：补装遇到已有不完整目标目录时必须在下载前安全报错，绝不递归删除用户内容；空目录正常安装仍可用。
    $script:NodeZipFixture = Join-Path $work 'node-fixture.zip'
    $nodeSrcInner = Join-Path $work 'node-zip-src\node-v24.24.0-win-x64'
    New-Item -ItemType Directory -Path $nodeSrcInner -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $nodeSrcInner 'node.exe'), 'stub-node', [Text.UTF8Encoding]::new($false))
    Compress-Archive -Path $nodeSrcInner -DestinationPath $script:NodeZipFixture -Force

    $script:DlMode = 'forbid'
    $script:DlCount = 0
    function Invoke-DownloadVerified([string]$Url, [string]$OutFile, [string]$ExpectedSha256 = '') {
        $script:DlCount++
        if ($script:DlMode -eq 'forbid') { throw "不应发起下载：$Url" }
        Copy-Item -LiteralPath $script:NodeZipFixture -Destination $OutFile -Force
    }
    $savedLad2 = $env:LOCALAPPDATA
    try {
        $env:LOCALAPPDATA = Join-Path $work 'guard-localappdata'
        $destLlvm = Join-Path $env:LOCALAPPDATA 'Programs\LLVM\23.1.7'
        New-Item -ItemType Directory -Path (Join-Path $destLlvm 'bin') -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $destLlvm 'KEEP-ME.txt'), 'partial llvm user data', [Text.UTF8Encoding]::new($false))
        [IO.File]::WriteAllText((Join-Path $destLlvm 'bin\clang.exe'), 'incomplete', [Text.UTF8Encoding]::new($false))
        $destNode = Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node-v24.24.0-win-x64'
        New-Item -ItemType Directory -Path $destNode -Force | Out-Null
        [IO.File]::WriteAllText((Join-Path $destNode 'KEEP-ME.txt'), 'partial node user data', [Text.UTF8Encoding]::new($false))

        $scratchL = Join-Path $work 'scratch-llvm-guard'
        New-Item -ItemType Directory -Path $scratchL -Force | Out-Null
        $script:DlMode = 'forbid'; $script:DlCount = 0
        Assert-Throws { Install-LlvmToolset $scratchL | Out-Null } '拒绝递归删除' 'LLVM 已有不完整目录拒绝删除'
        Assert-True ($script:DlCount -eq 0) 'LLVM 目标冲突必须在下载前报错'
        Assert-True ((Get-Content (Join-Path $destLlvm 'KEEP-ME.txt') -Raw) -eq 'partial llvm user data' -and (Test-Path (Join-Path $destLlvm 'bin\clang.exe'))) 'LLVM 原目录内容必须原封不动保留'

        $scratchN = Join-Path $work 'scratch-node-guard'
        New-Item -ItemType Directory -Path $scratchN -Force | Out-Null
        $script:DlCount = 0
        Assert-Throws { Install-NodeRuntime $scratchN | Out-Null } '拒绝递归删除' 'Node 已有不完整目录拒绝删除'
        Assert-True ($script:DlCount -eq 0) 'Node 目标冲突必须在下载前报错'
        Assert-True ((Get-Content (Join-Path $destNode 'KEEP-ME.txt') -Raw) -eq 'partial node user data') 'Node 原目录内容必须原封不动保留'

        # 目标不存在时正常安装分支仍可工作
        $env:LOCALAPPDATA = Join-Path $work 'fresh-localappdata'
        $script:DlMode = 'fresh-node'; $script:DlCount = 0
        $scratchFresh = Join-Path $work 'scratch-node-fresh'
        New-Item -ItemType Directory -Path $scratchFresh -Force | Out-Null
        $newNodeDir = Install-NodeRuntime $scratchFresh
        Assert-True ($newNodeDir -is [string] -and (Test-Path -LiteralPath (Join-Path $newNodeDir 'node.exe') -PathType Leaf)) '目标不存在时 Node 正常解压安装可用'
    } finally {
        if ($null -eq $savedLad2) { Remove-Item Env:LOCALAPPDATA -ErrorAction SilentlyContinue } else { $env:LOCALAPPDATA = $savedLad2 }
    }

    Write-Host 'PASS setup-windows.test.ps1'
} finally {
    Remove-VerifiedTempDir $work
}
