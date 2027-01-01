param([string]$ResultPath = '')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LlvmVersion = '23.1.7'
$MaxRequest = 16 * 1024 * 1024
$Over64Threshold = 64 * 1024 * 1024

function Find-Tool([string]$Name) {
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $null
}

function Resolve-LlvmTools {
    $required = @('clang', 'llvm-dlltool')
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
    if ($missing.Count -gt 0) { throw "缺少 LLVM 工具：$($missing -join ', ')" }
    return [ordered]@{ clang = (Find-Tool 'clang'); dlltool = (Find-Tool 'llvm-dlltool') }
}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class BridgeWin32 {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder sb, int n);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
    public static List<IntPtr> Find(uint pid, string cls) {
        var list = new List<IntPtr>();
        EnumWindows((h, l) => {
            uint p;
            GetWindowThreadProcessId(h, out p);
            if (p != pid) return true;
            var sb = new StringBuilder(64);
            GetClassNameW(h, sb, 64);
            if (sb.ToString() == cls) list.Add(h);
            return true;
        }, IntPtr.Zero);
        return list;
    }
}
'@

$dist = Join-Path $Root 'dist'
$prodExe = Join-Path $dist 'MyLifeOS.exe'
$prodDll = Join-Path $dist 'webview_core.dll'
$prodGuide = Join-Path $dist '档案格式.md'
foreach ($p in @($prodExe, $prodDll, $prodGuide)) {
    if (-not (Test-Path -LiteralPath $p)) { throw "缺少发布产物：$p（请先运行 scripts/build.ps1）" }
}
$tools = Resolve-LlvmTools
$clang = $tools.clang
$dlltool = $tools.dlltool
$node = Find-Tool 'node'
if (-not $node) { throw '缺少 node（前端构建前置条件）' }
$esbuild = Join-Path $Root 'ui\node_modules\esbuild\bin\esbuild'
if (-not (Test-Path -LiteralPath $esbuild)) { throw '缺少 esbuild，请先运行 scripts/build.ps1' }

$distFilesBefore = @(Get-ChildItem -LiteralPath $dist -Recurse -File | ForEach-Object { $_.FullName.Substring($dist.Length).TrimStart('\') } | Sort-Object)
$prodHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $prodExe).Hash.ToLowerInvariant()
$temp = Join-Path $env:TEMP ("mylifeos-bridge-verify-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $temp -Force | Out-Null
$passed = $false
$summary = [ordered]@{}
$proc = $null
$savedLocalAppData = $env:LOCALAPPDATA
$savedProxyArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS

try {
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
    $hostDefPath = Join-Path $temp 'host.def'
    [IO.File]::WriteAllText($hostDefPath, $hostDef + "`n", [Text.UTF8Encoding]::new($false))
    $hostLib = Join-Path $temp 'host.lib'
    & $dlltool -m i386:x86-64 -d $hostDefPath -l $hostLib
    if ($LASTEXITCODE -ne 0) { throw 'llvm-dlltool 生成 host.lib 失败' }

    $harness = Join-Path $temp 'harness'
    New-Item -ItemType Directory -Path (Join-Path $harness 'ui\dist') -Force | Out-Null
    $harnessExe = Join-Path $harness 'MyLifeOS.exe'
    $harnessDll = Join-Path $harness 'webview_core.dll'
    Copy-Item -LiteralPath $prodExe -Destination $harnessExe -Force
    Copy-Item -LiteralPath (Join-Path $Root 'scripts\bridge-harness\index.html') -Destination (Join-Path $harness 'ui\dist\index.html') -Force
    [IO.File]::WriteAllText((Join-Path $harness 'ui\dist\style.css'), '', [Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $harness 'ui\dist\app.js'), '', [Text.UTF8Encoding]::new($false))
    & $clang -shared -O2 -std=c11 -D_CRT_SECURE_NO_WARNINGS (Join-Path $Root 'scripts\bridge-harness\test_core.c') $hostLib -luser32 -o $harnessDll
    if ($LASTEXITCODE -ne 0) { throw '编译 test_core.c 失败' }

    $decoy = Join-Path $temp 'decoy'
    New-Item -ItemType Directory -Path $decoy -Force | Out-Null
    Copy-Item -LiteralPath $prodDll -Destination (Join-Path $decoy 'webview_core.dll') -Force

    $env:Path = (($env:Path -split ';') | Where-Object { $_ -and -not (Test-Path -LiteralPath (Join-Path $_ 'python.exe')) }) -join ';'
    $pythonInPath = $false
    try { $null = Get-Command python -ErrorAction Stop; $pythonInPath = $true } catch {}
    # 为 harness 使用独立 WebView2 用户目录，避免附加到本机已运行实例的浏览器进程导致代理参数与安全测试失效。
    $isolatedLocalAppData = Join-Path $temp 'local-appdata'
    New-Item -ItemType Directory -Path $isolatedLocalAppData -Force | Out-Null
    $env:LOCALAPPDATA = $isolatedLocalAppData
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--proxy-server=127.0.0.1:9'
    try {
        $proc = Start-Process -FilePath $harnessExe -WorkingDirectory $decoy -PassThru
    } finally {
        $env:LOCALAPPDATA = $savedLocalAppData
        if ($null -eq $savedProxyArgs) { Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue } else { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $savedProxyArgs }
    }
    $reportPath = Join-Path $harness 'report.b64'
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $reportPath)) {
        if ($proc.HasExited) { throw "harness 提前退出 rc=$($proc.ExitCode)" }
        Start-Sleep -Milliseconds 200
    }
    if (-not (Test-Path -LiteralPath $reportPath)) { throw 'harness 报告超时' }
    $reportRaw = [Text.Encoding]::ASCII.GetString([Convert]::FromBase64String((Get-Content -LiteralPath $reportPath -Raw -Encoding ascii).Trim()))
    $report = $reportRaw | ConvertFrom-Json

    $windows = [BridgeWin32]::Find([uint32]$proc.Id, 'MyLifeOSWindow')
    $windowCount = @($windows).Count
    foreach ($h in $windows) { [void][BridgeWin32]::PostMessageW($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }
    $exited = $proc.WaitForExit(15000)
    if (-not $exited) { $proc.Kill(); $proc.WaitForExit(5000) | Out-Null }
    $exitCode = if ($exited) { $proc.ExitCode } else { -1 }

    $callsPath = Join-Path $harness 'calls.log'
    $calls = if (Test-Path -LiteralPath $callsPath) { @(Get-Content -LiteralPath $callsPath -Encoding utf8) } else { @() }
    $callSet = @($calls)
    $rejectedIds = @('bad-unknown', 'bad-body-type', 'bad-prev-type', 'bad-link-type', 'bad-nul', 'bad-extra', 'big-body', 'reenter-second', 'wrong-origin-1', 'bad-preview-params', 'bad-export-params', 'bad-plan-empty', 'bad-plan-uid', 'bad-plan-upper-uid', 'bad-plan-extra-item', 'bad-plan-confirmed-type', 'bad-plan-missing-links', 'bad-plan-top-extra', 'bad-plan-item-id', 'bad-refresh-params', 'bad-vault-create-params', 'bad-vault-migrate-params', 'bad-vault-migrate')
    $expectedIds = @('ok-choose-1', 'reordered-1', 'big-snapshot-1', 'over64-snapshot-1', 'after-big-save', 'trap-choose-1', 'trap-save-1', 'trap-plan-save-1', 'ok-plan-1', 'ok-refresh-1', 'after-trap-1', 'double-respond-1', 'reenter-first', 'ok-vault-create')
    $doubleRc = if (Test-Path -LiteralPath (Join-Path $harness 'double_rc.txt')) { [int](Get-Content -LiteralPath (Join-Path $harness 'double_rc.txt') -Raw).Trim() } else { 0 }
    $bigRc = if (Test-Path -LiteralPath (Join-Path $harness 'big_rc.txt')) { [int](Get-Content -LiteralPath (Join-Path $harness 'big_rc.txt') -Raw).Trim() } else { -99 }
    $over64Rc = if (Test-Path -LiteralPath (Join-Path $harness 'over64_rc.txt')) { [int](Get-Content -LiteralPath (Join-Path $harness 'over64_rc.txt') -Raw).Trim() } else { -99 }
    $trapWrites = if (Test-Path -LiteralPath (Join-Path $harness 'trap_writes.bin')) { (Get-Item -LiteralPath (Join-Path $harness 'trap_writes.bin')).Length } else { 0 }
    $trapPlanWrites = if (Test-Path -LiteralPath (Join-Path $harness 'trap_plan_writes.bin')) { (Get-Item -LiteralPath (Join-Path $harness 'trap_plan_writes.bin')).Length } else { 0 }

    $checks = [ordered]@{
        normalChooseOk = [bool]$report.normalChooseOk
        unknownRejected = [bool]$report.unknownRejected
        bodyTypeRejected = [bool]$report.bodyTypeRejected
        prevTypeRejected = [bool]$report.prevTypeRejected
        linkTypeRejected = [bool]$report.linkTypeRejected
        nulRejected = [bool]$report.nulRejected
        extraRejected = [bool]$report.extraRejected
        previewBadParamsRejected = [bool]$report.previewBadParamsRejected
        exportBadParamsRejected = [bool]$report.exportBadParamsRejected
        reorderedOk = [bool]$report.reorderedOk
        bigBodyRejected = [bool]$report.bigBodyRejected
        hugeRejected = [bool]$report.hugeRejected
        bigSnapshotOk = [bool]$report.bigSnapshotOk
        bigSnapshotOver16MiB = ([int64]$report.bigSnapshotLength -gt $MaxRequest)
        over64SnapshotOk = [bool]$report.over64SnapshotOk
        over64SnapshotOver64MiB = ([int64]$report.over64SnapshotLength -gt $Over64Threshold)
        afterBigSaveOk = [bool]$report.afterBigSaveOk
        trapChooseFallback = [bool]$report.trapChooseFallback
        trapSaveFallback = [bool]$report.trapSaveFallback
        planSaveValidOk = [bool]$report.planSaveValidOk
        refreshValidOk = [bool]$report.refreshValidOk
        planBadRejected = [bool]$report.planBadRejected
        refreshBadRejected = [bool]$report.refreshBadRejected
        vaultMethodsAllowed = [bool]$report.vaultMethodsAllowed
        vaultBadParamsRejected = [bool]$report.vaultBadParamsRejected
        trapPlanSaveFallback = [bool]$report.trapPlanSaveFallback
        trapPlanSaveSingleSideEffect = ($trapPlanWrites -eq 1)
        afterTrapWorks = [bool]$report.afterTrapWorks
        reenterFirstOk = [bool]$report.reenterFirstOk
        reenterSecondBusy = [bool]$report.reenterSecondBusy
        offlineFetchBlocked = [bool]$report.offlineFetchBlocked
        navStillLocal = [bool]$report.navStillLocal
        popupBlocked = [bool]$report.popupBlocked
        doubleResponseOnce = ($report.doubleResponseCount -eq 1)
        doubleRcNegative = ($doubleRc -lt 0)
        bigRespondRcZero = ($bigRc -eq 0)
        over64RespondRcZero = ($over64Rc -eq 0)
        trapSaveSingleSideEffect = ($trapWrites -eq 1)
        rejectedNotCalled = (@($rejectedIds | Where-Object { $callSet -contains $_ }).Count -eq 0)
        expectedAllCalled = (@($expectedIds | Where-Object { $callSet -notcontains $_ }).Count -eq 0)
        singleAppWindow = ($windowCount -eq 1)
        navLocalUrl = ([string]$report.locationHref).StartsWith('https://app.mylifeos.local/')
        exitZero = ($exitCode -eq 0)
        harnessUsesProdExe = ((Get-FileHash -Algorithm SHA256 -LiteralPath $harnessExe).Hash.ToLowerInvariant() -eq $prodHash)
        noPythonInPath = (-not $pythonInPath)
    }
    $harnessPassed = -not ($checks.Values -contains $false)

    $bridgeBundle = Join-Path $temp 'bridge.mjs'
    & $node $esbuild (Join-Path $Root 'ui\bridge.ts') --bundle --format=esm --platform=neutral --outfile=$bridgeBundle 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'esbuild 编译 ui/bridge.ts 失败' }
    $bridgeOut = (& $node (Join-Path $Root 'scripts\bridge-harness\bridge_state_test.mjs') $bridgeBundle 2>&1 | Out-String).Trim()
    $bridgePassed = ($LASTEXITCODE -eq 0) -and ($bridgeOut -match '"passed":true')

    $coreDir = Join-Path $temp 'core'
    $coreApp = Join-Path $coreDir 'app'
    New-Item -ItemType Directory -Path $coreApp -Force | Out-Null
    $coreExe = Join-Path $coreApp 'MyLifeOS.exe'
    & $clang -O2 -std=c11 -D_CRT_SECURE_NO_WARNINGS '-Wl,/export:mylifeos_host_respond' '-Wl,/export:mylifeos_host_choose_folder' '-Wl,/export:mylifeos_host_confirm_create' '-Wl,/export:mylifeos_host_save_file' (Join-Path $Root 'scripts\bridge-harness\core_rollback_test.c') (Join-Path $Root 'vendor\vault.lib') (Join-Path $Root 'vendor\argon2.lib') -lbcrypt -lnormaliz -ladvapi32 -luser32 -o $coreExe
    if ($LASTEXITCODE -ne 0) { throw '编译 core_rollback_test.c 失败' }
    Copy-Item -LiteralPath $prodDll -Destination (Join-Path $coreApp 'webview_core.dll') -Force
    Copy-Item -LiteralPath $prodGuide -Destination (Join-Path $coreApp '档案格式.md') -Force
    $coreOut = (& $coreExe 2>&1 | Out-String).Trim()
    $corePassed = ($LASTEXITCODE -eq 0) -and ($coreOut -match '"passed":true')
    $coreReport = $null
    if ($coreOut -match '^\{.*\}$') { $coreReport = $coreOut | ConvertFrom-Json }

    $distFilesAfter = @(Get-ChildItem -LiteralPath $dist -Recurse -File | ForEach-Object { $_.FullName.Substring($dist.Length).TrimStart('\') } | Sort-Object)
    $expectedDist = @('MyLifeOS.exe', 'manifest.json', 'webview_core.dll', 'ui\dist\app.js', 'ui\dist\index.html', 'ui\dist\style.css', '档案格式.md') | Sort-Object
    $distClean = (($distFilesAfter -join '|') -eq ($expectedDist -join '|')) -and (($distFilesBefore -join '|') -eq ($distFilesAfter -join '|'))

    $passed = $harnessPassed -and $bridgePassed -and $corePassed -and $distClean
    $summary = [ordered]@{
        passed = $passed
        harness = [ordered]@{ passed = $harnessPassed; checks = $checks; calls_total = $calls.Count; big_snapshot_length = $report.bigSnapshotLength; over64_snapshot_length = $report.over64SnapshotLength; iframe_webview_available = $report.iframeWebviewAvailable; location_href = $report.locationHref }
        bridge_ts = [ordered]@{ passed = $bridgePassed; output = $bridgeOut }
        core_rollback = [ordered]@{ passed = $corePassed; vault = $coreReport.vault; report = $coreReport }
        dist_clean = $distClean
        no_python_runner = $true
    }
} catch {
    $summary = [ordered]@{ passed = $false; error = $_.Exception.Message }
} finally {
    if ($proc -and -not $proc.HasExited) { try { $proc.Kill() } catch {} }
    if ($null -eq $savedLocalAppData) { Remove-Item Env:LOCALAPPDATA -ErrorAction SilentlyContinue } else { $env:LOCALAPPDATA = $savedLocalAppData }
    if ($null -eq $savedProxyArgs) { Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue } else { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $savedProxyArgs }
}

$json = $summary | ConvertTo-Json -Depth 8
if ($ResultPath) {
    $outFull = [IO.Path]::GetFullPath($ResultPath)
    [IO.File]::WriteAllText($outFull, $json + "`n", [Text.UTF8Encoding]::new($false))
}
Write-Host $json
if (-not $passed) {
    Write-Host "kept verification dir for diagnosis: $temp"
    exit 1
}
Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
