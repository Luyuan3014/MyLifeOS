param([string]$ResultPath = '')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LlvmVersion = '23.1.7'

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

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AiBridgeCredTest {
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredDeleteW(string target, uint type, uint flags);
}
'@

$clang = Resolve-LlvmClang
$temp = Join-Path $env:TEMP ("mylifeos-ai-bridge-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $temp -Force | Out-Null
$target = "MyLifeOS.AI.Test.$([guid]::NewGuid().ToString('N'))"
$passed = $false
$summary = [ordered]@{ passed = $false }

try {
    $unitExe = Join-Path $temp 'ai_unit_test.exe'
    & $clang -O2 -std=c11 -D_CRT_SECURE_NO_WARNINGS -Wall -Wextra -Wno-unused-parameter (Join-Path $Root 'scripts\bridge-harness\ai_unit_test.c') (Join-Path $Root 'native\ai_bridge.c') -ladvapi32 -o $unitExe
    if ($LASTEXITCODE -ne 0) { throw '编译 AI 桥单元测试失败。' }
    $unitOut = (& $unitExe $target 2>&1 | Out-String).Trim()
    $unitPassed = ($LASTEXITCODE -eq 0) -and ($unitOut -match '"passed":true')
    $summary['unit'] = [ordered]@{ passed = $unitPassed; output = $unitOut }
    $passed = $unitPassed
} catch {
    $summary['error'] = $_.Exception.Message
} finally {
    foreach ($suffix in 'Config', 'Key') {
        try { [void][AiBridgeCredTest]::CredDeleteW("$target.$suffix", 1, 0) } catch {}
    }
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
