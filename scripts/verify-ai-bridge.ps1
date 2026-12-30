param([string]$ResultPath = '')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LlvmVersion = '23.1.7'
$TestKey = 'sk-test-unit-key-123456'

function Find-Tool([string]$Name) {
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $null
}

function Resolve-LlvmClang {
    $clang = Find-Tool 'clang'
    if ($clang) { return $clang }
    $probe = @()
    if ($env:LLVM_BIN) { $probe += $env:LLVM_BIN }
    $probe += (Join-Path $env:LOCALAPPDATA "Programs\LLVM\$LlvmVersion\bin")
    $llvmBase = Join-Path $env:LOCALAPPDATA 'Programs\LLVM'
    if (Test-Path -LiteralPath $llvmBase) {
        $probe += @(Get-ChildItem -LiteralPath $llvmBase -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin' })
    }
    $probe += 'C:\Program Files\LLVM\bin'
    foreach ($dir in $probe) {
        $candidate = Join-Path $dir 'clang.exe'
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    throw '缺少 clang，无法编译 AI 桥专项测试。'
}

function Resolve-LlvmDlltool {
    $dlltool = Find-Tool 'llvm-dlltool'
    if ($dlltool) { return $dlltool }
    $probe = @()
    if ($env:LLVM_BIN) { $probe += $env:LLVM_BIN }
    $probe += (Join-Path $env:LOCALAPPDATA "Programs\LLVM\$LlvmVersion\bin")
    $llvmBase = Join-Path $env:LOCALAPPDATA 'Programs\LLVM'
    if (Test-Path -LiteralPath $llvmBase) {
        $probe += @(Get-ChildItem -LiteralPath $llvmBase -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin' })
    }
    $probe += 'C:\Program Files\LLVM\bin'
    foreach ($dir in $probe) {
        $candidate = Join-Path $dir 'llvm-dlltool.exe'
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    throw '缺少 llvm-dlltool，无法生成 AI 桥测试宿主导入库。'
}

function Get-RequestHeader($Request, [string]$Name) {
    if ($null -eq $Request -or $null -eq $Request.headers) { return $null }
    $prop = $Request.headers.PSObject.Properties[$Name]
    if ($null -eq $prop) { return $null }
    return [string]$prop.Value
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AiBridgeCredTest {
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredDeleteW(string target, uint type, uint flags);
}
'@

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class AiBridgeWin32 {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder sb, int n);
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

function Write-AiHarnessPage([string]$TemplatePath, [string]$DestPath, [string]$Mode, [int]$Port, [string]$Key) {
    $html = [IO.File]::ReadAllText($TemplatePath, [Text.UTF8Encoding]::new($false))
    $html = $html.Replace('__PORT__', [string]$Port).Replace('__TEST_KEY__', $Key).Replace('__MODE__', $Mode)
    [IO.File]::WriteAllText($DestPath, $html, [Text.UTF8Encoding]::new($false))
}

function Wait-AiReport([System.Diagnostics.Process]$Proc, [string]$ReportPath, [int]$TimeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $ReportPath)) {
        if ($Proc.HasExited) { throw "AI 页面验证提前退出（rc=$($Proc.ExitCode)）。" }
        Start-Sleep -Milliseconds 150
    }
    if (-not (Test-Path -LiteralPath $ReportPath)) { throw 'AI 页面验证报告超时。' }
    $b64 = (Get-Content -LiteralPath $ReportPath -Raw -Encoding ascii).Trim()
    $raw = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
    return $raw | ConvertFrom-Json
}

function Close-AiWindow([System.Diagnostics.Process]$Proc, [int]$WaitMs) {
    $windows = [AiBridgeWin32]::Find([uint32]$Proc.Id, 'MyLifeOSWindow')
    foreach ($h in $windows) { [void][AiBridgeWin32]::PostMessageW($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }
    $exited = $Proc.WaitForExit($WaitMs)
    if (-not $exited) {
        try { $Proc.Kill() } catch {}
        try { [void]$Proc.WaitForExit(5000) } catch {}
        return -1
    }
    return $Proc.ExitCode
}

function Start-AiProcess([string]$ExePath, [string]$WorkDir, [string]$CredTarget, [string]$LocalAppData) {
    $oldLocal = $env:LOCALAPPDATA
    $oldTarget = $env:MYLIFEOS_AI_CREDENTIAL_TARGET
    try {
        $env:LOCALAPPDATA = $LocalAppData
        $env:MYLIFEOS_AI_CREDENTIAL_TARGET = $CredTarget
        return Start-Process -FilePath $ExePath -WorkingDirectory $WorkDir -PassThru
    } finally {
        if ($null -eq $oldLocal) { Remove-Item Env:LOCALAPPDATA -ErrorAction SilentlyContinue } else { $env:LOCALAPPDATA = $oldLocal }
        if ($null -eq $oldTarget) { Remove-Item Env:MYLIFEOS_AI_CREDENTIAL_TARGET -ErrorAction SilentlyContinue } else { $env:MYLIFEOS_AI_CREDENTIAL_TARGET = $oldTarget }
    }
}

$clang = Resolve-LlvmClang
$dlltool = Resolve-LlvmDlltool
$node = Find-Tool 'node'
if (-not $node) { throw '缺少 node，无法启动 AI 本地模拟服务。' }
$temp = Join-Path $env:TEMP ("mylifeos-ai-bridge-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $temp -Force | Out-Null
$target = "MyLifeOS.AI.Test.$([guid]::NewGuid().ToString('N'))"
$unitTarget = "$target.unit"
$e2eKey = "sk-test-e2e-$([guid]::NewGuid().ToString('N'))"
$passed = $false
$summary = [ordered]@{ passed = $false }
$server = $null
$proc = $null
$logPath = Join-Path $temp 'requests.jsonl'
$portFile = Join-Path $temp 'port.txt'
$port6File = Join-Path $temp 'port6.txt'

try {
    $server = Start-Process -FilePath $node -ArgumentList @((Join-Path $Root 'scripts\bridge-harness\ai_mock_server.mjs'), $logPath, $portFile, $port6File) -PassThru -WindowStyle Hidden
    $deadline = (Get-Date).AddSeconds(8)
    while (-not (Test-Path -LiteralPath $portFile) -and (Get-Date) -lt $deadline) {
        if ($server.HasExited) { throw 'AI 模拟服务提前退出。' }
        Start-Sleep -Milliseconds 50
    }
    if (-not (Test-Path -LiteralPath $portFile)) { throw 'AI 模拟服务启动超时。' }
    $port = [int](Get-Content -LiteralPath $portFile -Raw -Encoding utf8).Trim()
    $port6 = 0
    $deadline6 = (Get-Date).AddMilliseconds(800)
    while (-not (Test-Path -LiteralPath $port6File) -and (Get-Date) -lt $deadline6) { Start-Sleep -Milliseconds 50 }
    if (Test-Path -LiteralPath $port6File) { $port6 = [int](Get-Content -LiteralPath $port6File -Raw -Encoding utf8).Trim() }

    $unitExe = Join-Path $temp 'ai_unit_test.exe'
    & $clang -O2 -std=c11 -D_CRT_SECURE_NO_WARNINGS -DMYLIFEOS_AI_TIMEOUT_MS=1600u -DMYLIFEOS_AI_IDLE_TIMEOUT_MS=600u -Wall -Wextra -Wno-unused-parameter (Join-Path $Root 'scripts\bridge-harness\ai_unit_test.c') (Join-Path $Root 'native\ai_bridge.c') -lwinhttp -ladvapi32 -luser32 -o $unitExe
    if ($LASTEXITCODE -ne 0) { throw '编译 AI 桥单元测试失败。' }
    $unitArgs = @($unitTarget, [string]$port)
    if ($port6 -gt 0) { $unitArgs += [string]$port6 }
    $unitOut = (& $unitExe @unitArgs 2>&1 | Out-String).Trim()
    $unitPassed = ($LASTEXITCODE -eq 0) -and ($unitOut -match '"passed":true')
    $summary['unit'] = [ordered]@{ passed = $unitPassed; output = $unitOut; ipv6 = ($port6 -gt 0) }

    $requests = @()
    if (Test-Path -LiteralPath $logPath) {
        $requests = @(Get-Content -LiteralPath $logPath -Encoding utf8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json })
    }
    $logChecks = [ordered]@{}
    $mainRequests = @($requests | Where-Object { [string]$_.host -like '127.0.0.1:*' })
    $v1 = @($mainRequests | Where-Object { $_.url -eq '/v1/chat/completions' })
    $jsonReq = @($mainRequests | Where-Object { $_.url -eq '/json/chat/completions' } | Select-Object -First 1)
    $echoReq = @($mainRequests | Where-Object { $_.url -eq '/echo/chat/completions' })
    $echoLarge = @($echoReq | Where-Object { $_.body.Length -gt 1000 } | Select-Object -First 1)
    $echoSmall = @($echoReq | Where-Object { $_.body.Length -le 1000 } | Select-Object -First 1)
    $v1Body = if ($v1.Count -gt 0) { $v1[0].body | ConvertFrom-Json } else { $null }
    $expectedPrompt = '你好"\' + "`n" + '世界'
    $logChecks['stream_request_post'] = ($v1.Count -eq 1 -and $v1[0].method -eq 'POST')
    $logChecks['stream_auth_bearer'] = ($v1.Count -eq 1 -and (Get-RequestHeader $v1[0] 'authorization') -ceq "Bearer $TestKey")
    $logChecks['stream_body_exact_fields'] = ($null -ne $v1Body -and ((@($v1Body.PSObject.Properties.Name) | Sort-Object) -join ',') -ceq 'messages,model,stream')
    $logChecks['stream_body_values'] = ($null -ne $v1Body -and $v1Body.model -eq 'unit-model' -and $v1Body.stream -eq $true -and @($v1Body.messages).Count -eq 1 -and $v1Body.messages[0].role -eq 'user' -and $v1Body.messages[0].content -ceq $expectedPrompt)
    $logChecks['json_request'] = ($jsonReq.Count -eq 1 -and (Get-RequestHeader $jsonReq[0] 'authorization') -ceq "Bearer $TestKey")
    $logChecks['no_key_request_has_no_auth'] = ($echoSmall.Count -eq 1 -and $null -eq (Get-RequestHeader $echoSmall[0] 'authorization'))
    $logChecks['no_key_request_body'] = ($echoSmall.Count -eq 1 -and (($echoSmall[0].body | ConvertFrom-Json).messages[0].content -ceq 'no-key-prompt'))
    $logChecks['prompt_limit_body_16k'] = ($echoLarge.Count -eq 1 -and $null -eq (Get-RequestHeader $echoLarge[0] 'authorization') -and (($echoLarge[0].body | ConvertFrom-Json).messages[0].content.Length -eq 16384))
    $logChecks['key_never_in_body'] = (@($requests | Where-Object { $_.body -like "*$TestKey*" }).Count -eq 0)
    $logChecks['redirect_not_followed'] = ($v1.Count -eq 1 -and @($mainRequests | Where-Object { $_.url -eq '/redirect/chat/completions' }).Count -eq 1)
    $logChecks['error_route_called_once'] = (@($mainRequests | Where-Object { $_.url -eq '/error/chat/completions' }).Count -eq 1)
    $logChecks['oversize_route_called_once'] = (@($mainRequests | Where-Object { $_.url -eq '/big/chat/completions' }).Count -eq 1)
    $logChecks['timeout_routes_called'] = (@($mainRequests | Where-Object { $_.url -eq '/stall/chat/completions' }).Count -eq 1 -and @($mainRequests | Where-Object { $_.url -eq '/hang/chat/completions' }).Count -eq 5)
    if ($port6 -gt 0) {
        $ipv6Requests = @($requests | Where-Object { ([string]$_.host).StartsWith('[::1]:') })
        $logChecks['ipv6_loopback_no_auth'] = ($ipv6Requests.Count -eq 1 -and $null -eq (Get-RequestHeader $ipv6Requests[0] 'authorization'))
    }
    $logPassed = -not ($logChecks.Values -contains $false)
    $summary['unit_log'] = [ordered]@{ passed = $logPassed; checks = $logChecks; requests = $requests.Count }

    $distExe = Join-Path $Root 'dist\MyLifeOS.exe'
    if (-not (Test-Path -LiteralPath $distExe)) { throw '缺少 dist\MyLifeOS.exe，请先运行 scripts\build.ps1。' }
    $unitLogCount = if (Test-Path -LiteralPath $logPath) { @(Get-Content -LiteralPath $logPath -Encoding utf8 | Where-Object { $_.Trim() }).Count } else { 0 }
    $harnessDir = Join-Path $temp 'harness'
    $uiDist = Join-Path $harnessDir 'ui\dist'
    New-Item -ItemType Directory -Path $uiDist -Force | Out-Null
    $harnessExe = Join-Path $harnessDir 'MyLifeOS.exe'
    Copy-Item -LiteralPath $distExe -Destination $harnessExe -Force
    [IO.File]::WriteAllText((Join-Path $uiDist 'style.css'), '', [Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $uiDist 'app.js'), '', [Text.UTF8Encoding]::new($false))
    $hostDef = @"
LIBRARY MyLifeOS.exe
EXPORTS
    mylifeos_host_respond
    mylifeos_host_choose_folder
    mylifeos_host_confirm_create
    mylifeos_host_save_file
"@
    $hostDefPath = Join-Path $temp 'host.def'
    [IO.File]::WriteAllText($hostDefPath, $hostDef + "`n", [Text.UTF8Encoding]::new($false))
    $hostLib = Join-Path $temp 'host.lib'
    & $dlltool -m i386:x86-64 -d $hostDefPath -l $hostLib
    if ($LASTEXITCODE -ne 0) { throw 'llvm-dlltool 生成 AI 测试宿主导入库失败。' }
    $testCoreDll = Join-Path $harnessDir 'webview_core.dll'
    & $clang -shared -O2 -std=c11 -D_CRT_SECURE_NO_WARNINGS (Join-Path $Root 'scripts\bridge-harness\test_core.c') $hostLib -luser32 -o $testCoreDll
    if ($LASTEXITCODE -ne 0) { throw '编译 AI 桥测试核心桩失败。' }
    $isolatedLocal = Join-Path $temp 'local-appdata'
    New-Item -ItemType Directory -Path $isolatedLocal -Force | Out-Null
    $templatePath = Join-Path $Root 'scripts\bridge-harness\ai_index.html'
    $indexPath = Join-Path $uiDist 'index.html'
    $reportPath = Join-Path $harnessDir 'report.b64'
    $callsPath = Join-Path $harnessDir 'calls.log'
    $e2ePrompt = '测试提示词 "引号"' + "`n" + '换行'
    $e2eChecks = [ordered]@{}

    if (Test-Path -LiteralPath $reportPath) { Remove-Item -LiteralPath $reportPath -Force }
    Write-AiHarnessPage $templatePath $indexPath 'full' $port $e2eKey
    $proc = Start-AiProcess $harnessExe $harnessDir $target $isolatedLocal
    $fullReport = Wait-AiReport $proc $reportPath 75
    $fullExit = Close-AiWindow $proc 10000
    $proc = $null
    $fullChecks = @($fullReport.checks.PSObject.Properties | ForEach-Object { [bool]$_.Value })
    $fullPagePassed = ($null -eq $fullReport.PSObject.Properties['scriptError']) -and @($fullReport.failures).Count -eq 0 -and -not ($fullChecks -contains $false) -and $fullChecks.Count -ge 30 -and $fullReport.nonStringMessages -eq 0 -and $fullReport.parseErrors -eq 0 -and $fullReport.keyLeakCount -eq 0
    $e2eChecks['full_page'] = $fullPagePassed
    $e2eChecks['full_exit_zero'] = ($fullExit -eq 0)

    if (Test-Path -LiteralPath $reportPath) { Remove-Item -LiteralPath $reportPath -Force }
    Write-AiHarnessPage $templatePath $indexPath 'persist' $port $e2eKey
    $proc = Start-AiProcess $harnessExe $harnessDir $target $isolatedLocal
    $persistReport = Wait-AiReport $proc $reportPath 30
    $persistExit = Close-AiWindow $proc 10000
    $proc = $null
    $persistChecks = @($persistReport.checks.PSObject.Properties | ForEach-Object { [bool]$_.Value })
    $persistPagePassed = ($null -eq $persistReport.PSObject.Properties['scriptError']) -and @($persistReport.failures).Count -eq 0 -and -not ($persistChecks -contains $false) -and $persistChecks.Count -ge 2 -and $persistReport.nonStringMessages -eq 0 -and $persistReport.parseErrors -eq 0 -and $persistReport.keyLeakCount -eq 0
    $e2eChecks['persist_page'] = $persistPagePassed
    $e2eChecks['persist_exit_zero'] = ($persistExit -eq 0)

    $beforeCloseCount = if (Test-Path -LiteralPath $logPath) { @(Get-Content -LiteralPath $logPath -Encoding utf8 | Where-Object { $_.Trim() }).Count } else { 0 }
    Write-AiHarnessPage $templatePath $indexPath 'close' $port $e2eKey
    $proc = Start-AiProcess $harnessExe $harnessDir $target $isolatedLocal
    $closeStarted = $false
    $deadlineClose = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadlineClose -and -not $closeStarted) {
        if ($proc.HasExited) { throw "关窗测试提前退出（rc=$($proc.ExitCode)）。" }
        if (Test-Path -LiteralPath $logPath) {
            $lines = @(Get-Content -LiteralPath $logPath -Encoding utf8 | Where-Object { $_.Trim() })
            if ($lines.Count -gt $beforeCloseCount) {
                for ($i = $beforeCloseCount; $i -lt $lines.Count; $i++) {
                    $entry = $lines[$i] | ConvertFrom-Json
                    if ($entry.url -eq '/slow/chat/completions' -and $entry.body -like '*"model":"close-model"*') { $closeStarted = $true; break }
                }
            }
        }
        if (-not $closeStarted) { Start-Sleep -Milliseconds 100 }
    }
    $e2eChecks['close_request_inflight'] = $closeStarted
    $closeStart = Get-Date
    $closeExit = Close-AiWindow $proc 6000
    $closeElapsedMs = [int]((Get-Date) - $closeStart).TotalMilliseconds
    $proc = $null
    $e2eChecks['close_exit_zero'] = ($closeExit -eq 0)
    $e2eChecks['close_within_timeout'] = ($closeElapsedMs -lt 5000)

    $allLogged = @(Get-Content -LiteralPath $logPath -Encoding utf8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json })
    $e2eRequests = @($allLogged | Select-Object -Skip $unitLogCount | Where-Object { [string]$_.host -like '127.0.0.1:*' })
    $e2eV1 = @($e2eRequests | Where-Object { $_.url -eq '/v1/chat/completions' })
    $e2eJson = @($e2eRequests | Where-Object { $_.url -eq '/json/chat/completions' })
    $e2eError = @($e2eRequests | Where-Object { $_.url -eq '/error/chat/completions' })
    $e2eRedirect = @($e2eRequests | Where-Object { $_.url -eq '/redirect/chat/completions' })
    $e2eBig = @($e2eRequests | Where-Object { $_.url -eq '/big/chat/completions' })
    $e2eSlow = @($e2eRequests | Where-Object { $_.url -eq '/slow/chat/completions' })
    $e2eEcho = @($e2eRequests | Where-Object { $_.url -eq '/echo/chat/completions' })
    $e2eV1Body = if ($e2eV1.Count -eq 1) { $e2eV1[0].body | ConvertFrom-Json } else { $null }
    $e2eChecks['log_v1_once'] = ($e2eV1.Count -eq 1 -and $e2eV1[0].method -eq 'POST' -and (Get-RequestHeader $e2eV1[0] 'authorization') -ceq "Bearer $e2eKey")
    $e2eChecks['log_v1_body'] = ($null -ne $e2eV1Body -and ((@($e2eV1Body.PSObject.Properties.Name) | Sort-Object) -join ',') -ceq 'messages,model,stream' -and $e2eV1Body.model -eq 'e2e-model' -and $e2eV1Body.stream -eq $true -and @($e2eV1Body.messages).Count -eq 1 -and $e2eV1Body.messages[0].role -eq 'user' -and $e2eV1Body.messages[0].content -ceq $e2ePrompt)
    $e2eChecks['log_json_two'] = ($e2eJson.Count -eq 2 -and @($e2eJson | Where-Object { (Get-RequestHeader $_ 'authorization') -cne "Bearer $e2eKey" }).Count -eq 0)
    $e2eChecks['log_error_once'] = ($e2eError.Count -eq 1 -and (Get-RequestHeader $e2eError[0] 'authorization') -ceq "Bearer $e2eKey")
    $e2eChecks['log_redirect_once'] = ($e2eRedirect.Count -eq 1 -and $e2eV1.Count -eq 1)
    $e2eChecks['log_big_once'] = ($e2eBig.Count -eq 1)
    $e2eChecks['log_slow_six'] = ($e2eSlow.Count -eq 6 -and @($e2eSlow | Where-Object { (Get-RequestHeader $_ 'authorization') -cne "Bearer $e2eKey" }).Count -eq 0)
    $e2eChecks['log_close_slow_body'] = (@($e2eSlow | Where-Object { $_.body -like '*"model":"close-model"*' }).Count -eq 1)
    $e2eChecks['log_echo_persist'] = ($e2eEcho.Count -eq 1 -and (Get-RequestHeader $e2eEcho[0] 'authorization') -ceq "Bearer $e2eKey" -and (($e2eEcho[0].body | ConvertFrom-Json).model -eq 'persist-model') -and (($e2eEcho[0].body | ConvertFrom-Json).messages[0].content -ceq 'persist-check'))
    $e2eChecks['log_key_not_in_body'] = (@($e2eRequests | Where-Object { $_.body -like "*$e2eKey*" }).Count -eq 0)
    $coreCalls = if (Test-Path -LiteralPath $callsPath) { @(Get-Content -LiteralPath $callsPath -Encoding utf8 | Where-Object { $_.Trim() }) } else { @() }
    $e2eChecks['ai_methods_not_forwarded_to_core'] = ($coreCalls.Count -eq 2 -and @($coreCalls | Where-Object { $_ -cne 'req-report' }).Count -eq 0)
    $e2eLogPassed = -not ($e2eChecks.Values -contains $false)
    $summary['e2e'] = [ordered]@{
        passed = ($fullPagePassed -and $fullExit -eq 0 -and $persistPagePassed -and $persistExit -eq 0 -and $e2eLogPassed)
        checks = $e2eChecks
        full_checks = $fullReport.checks
        full_failures = @($fullReport.failures)
        persist_checks = $persistReport.checks
        persist_failures = @($persistReport.failures)
        full_exit = $fullExit
        persist_exit = $persistExit
        close_exit = $closeExit
        close_elapsed_ms = $closeElapsedMs
        stream_chunks = $fullReport.streamChunkCount
        key_leak_count = ([int]$fullReport.keyLeakCount + [int]$persistReport.keyLeakCount)
    }
    $passed = $unitPassed -and $logPassed -and $e2eLogPassed -and $fullPagePassed -and ($fullExit -eq 0) -and $persistPagePassed -and ($persistExit -eq 0)
} catch {
    $summary['error'] = $_.Exception.Message
} finally {
    if ($proc -and -not $proc.HasExited) { try { $proc.Kill() } catch {} }
    if ($server -and -not $server.HasExited) { try { Stop-Process -Id $server.Id -Force } catch {} }
    try { [void][AiBridgeCredTest]::CredDeleteW($target, 1, 0) } catch {}
    try { [void][AiBridgeCredTest]::CredDeleteW($unitTarget, 1, 0) } catch {}
}

$summary['passed'] = $passed
$json = $summary | ConvertTo-Json -Depth 8
if ($ResultPath) {
    $outFull = [IO.Path]::GetFullPath($ResultPath)
    [IO.File]::WriteAllText($outFull, $json + "`n", [Text.UTF8Encoding]::new($false))
}
Write-Host $json
if ($passed) {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
    exit 0
}
Write-Host "kept AI bridge test dir for diagnosis: $temp"
exit 1
