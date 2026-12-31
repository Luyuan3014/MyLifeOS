[CmdletBinding()]
param(
    [switch]$Check,
    [string]$SourceDir = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# 从固定 Unicode 15.0.0 UCD 官方文件生成冲突键用的单码点无条件小写静态表。
# 映射规则：SpecialCasing.txt 无条件项优先，否则 UnicodeData.txt 第 14 字段（Simple_Lowercase_Mapping），
# 未列出保持原样。已核对与 Python 3.12（unicodedata 15.0.0）chr(cp).lower() 在全部非代理码点零差异。

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$TargetPath = Join-Path $Root 'native\vault_unicode_tables.h'
$UcdVersion = '15.0.0'
$UnicodeDataSha256 = '806e9aed65037197f1ec85e12be6e8cd870fc5608b4de0fffd990f689f376a73'
$SpecialCasingSha256 = '78b29c64b5840d25c11a9f31b665ee551b8a499eca6c70d770fcad7dd710f494'
$UnicodeDataName = 'UnicodeData.txt'
$SpecialCasingName = 'SpecialCasing.txt'

function Assert-Sha256([string]$Path, [string]$Expected) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "缺少 UCD 文件：$Path" }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
    if ($actual -cne $Expected.ToLowerInvariant()) {
        throw "UCD 文件 SHA-256 不匹配：$Path（期望 $Expected，实际 $actual）"
    }
}

$tempDir = $null
try {
    if ($SourceDir) {
        $srcDir = (Resolve-Path -LiteralPath $SourceDir).Path
    } else {
        $tempBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
        $tempDir = Join-Path $tempBase ('mylifeos-vault-ucd-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
        $srcDir = $tempDir
        $prevProgress = $ProgressPreference
        try {
            $ProgressPreference = 'SilentlyContinue'
            foreach ($name in @($UnicodeDataName, $SpecialCasingName)) {
                $url = "https://www.unicode.org/Public/$UcdVersion/ucd/$name"
                Invoke-WebRequest -Uri $url -OutFile (Join-Path $srcDir $name) -UseBasicParsing -TimeoutSec 180
            }
        } finally {
            $ProgressPreference = $prevProgress
        }
    }

    $udPath = Join-Path $srcDir $UnicodeDataName
    $scPath = Join-Path $srcDir $SpecialCasingName
    Assert-Sha256 $udPath $UnicodeDataSha256
    Assert-Sha256 $scPath $SpecialCasingSha256

    $simple = @{}
    foreach ($line in [IO.File]::ReadAllLines($udPath, [Text.Encoding]::UTF8)) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $p = $line.Split(';')
        if ($p.Count -lt 14) { throw "UnicodeData.txt 字段不足：$line" }
        if ($p[13].Length -gt 0) {
            $cp = [uint32][Convert]::ToUInt32($p[0], 16)
            $simple[$cp] = [uint32][Convert]::ToUInt32($p[13], 16)
        }
    }

    $special = @{}
    foreach ($raw in [IO.File]::ReadAllLines($scPath, [Text.Encoding]::UTF8)) {
        $hashIdx = $raw.IndexOf('#')
        $line = if ($hashIdx -ge 0) { $raw.Substring(0, $hashIdx) } else { $raw }
        $line = $line.Trim()
        if ($line.Length -eq 0) { continue }
        $p = $line.Split(';') | ForEach-Object { $_.Trim() }
        if ($p.Count -lt 5) { throw "SpecialCasing.txt 格式非法：$line" }
        if ($p[4].Length -eq 0) {
            $cp = [uint32][Convert]::ToUInt32($p[0], 16)
            $vals = [uint32[]]@($p[1].Split(' ', [StringSplitOptions]::RemoveEmptyEntries) | ForEach-Object { [uint32][Convert]::ToUInt32($_, 16) })
            $special[$cp] = $vals
        }
    }

    $cps = [uint32[]]@($simple.Keys + $special.Keys | Sort-Object -Unique)
    $runs = [System.Collections.Generic.List[string]]::new()
    $exps = [System.Collections.Generic.List[string]]::new()
    $runFirst = [uint32]0
    $runLast = [uint32]0
    $runDelta = [int64]0
    $inRun = $false

    $flushRun = {
        if ($inRun) {
            $runs.Add(('        {{ 0x{0:X}u, 0x{1:X}u, {2} }},' -f $runFirst, $runLast, $runDelta))
            $script:inRun = $false
        }
    }

    foreach ($cp in $cps) {
        [uint32[]]$m = $null
        if ($special.ContainsKey($cp)) { $m = $special[$cp] } else { $m = [uint32[]]@($simple[$cp]) }
        if ($m.Count -gt 1) {
            & $flushRun
            if ($m.Count -ne 2) { throw ('超出预期的无条件多字符小写映射：U+{0:X}' -f $cp) }
            $exps.Add(('        {{ 0x{0:X}u, {{ 0x{1:X}u, 0x{2:X}u }}, 2u }},' -f $cp, $m[0], $m[1]))
            continue
        }
        $t = $m[0]
        if ($t -eq $cp) {
            & $flushRun
            continue
        }
        $d = [int64]$t - [int64]$cp
        if ($inRun -and $runDelta -eq $d -and ([int64]$runLast + 1) -eq [int64]$cp) {
            $runLast = $cp
        } else {
            & $flushRun
            $runFirst = $cp
            $runLast = $cp
            $runDelta = $d
            $inRun = $true
        }
    }
    & $flushRun

    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.Add('/* 由 scripts/build-vault-tables.ps1 自动生成，请勿手工编辑。 */')
    $lines.Add('/* 来源：Unicode Character Database 15.0.0 官方 UnicodeData.txt 与 SpecialCasing.txt。 */')
    $lines.Add("/* UnicodeData.txt URL: https://www.unicode.org/Public/$UcdVersion/ucd/$UnicodeDataName */")
    $lines.Add("/* UnicodeData.txt SHA-256: $UnicodeDataSha256 */")
    $lines.Add("/* SpecialCasing.txt URL: https://www.unicode.org/Public/$UcdVersion/ucd/$SpecialCasingName */")
    $lines.Add("/* SpecialCasing.txt SHA-256: $SpecialCasingSha256 */")
    $lines.Add('/*')
    $lines.Add(' * Copyright © 1991-2022 Unicode, Inc.')
    $lines.Add(' * Unicode Data Files under http://www.unicode.org/Public/ are Unicode Data Files.')
    $lines.Add(' *')
    $lines.Add(' * COPYRIGHT AND PERMISSION NOTICE (Unicode License v2 / Unicode-DFS-2016)')
    $lines.Add(' * Permission is hereby granted, free of charge, to any person obtaining a copy of')
    $lines.Add(' * the Unicode data files and any associated documentation (the "Data Files") or')
    $lines.Add(' * Unicode software and any associated documentation (the "Software") to deal in')
    $lines.Add(' * the Data Files or Software without restriction, including without limitation')
    $lines.Add(' * the rights to use, copy, modify, merge, publish, distribute, and/or sell copies')
    $lines.Add(' * of the Data Files or Software, and to permit persons to whom the Data Files or')
    $lines.Add(' * Software are furnished to do so, provided that either (a) this copyright and')
    $lines.Add(' * permission notice appear with all copies of the Data Files or Software, or')
    $lines.Add(' * (b) this copyright and permission notice appear in associated Documentation.')
    $lines.Add(' *')
    $lines.Add(' * THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,')
    $lines.Add(' * EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,')
    $lines.Add(' * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF THIRD PARTY RIGHTS.')
    $lines.Add(' * IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE BE')
    $lines.Add(' * LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES, OR ANY')
    $lines.Add(' * DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN')
    $lines.Add(' * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN')
    $lines.Add(' * CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA FILES OR SOFTWARE.')
    $lines.Add(' *')
    $lines.Add(' * Except as contained in this notice, the name of a copyright holder shall not be')
    $lines.Add(' * used in advertising or otherwise to promote the sale, use or other dealings in')
    $lines.Add(' * these Data Files or Software without prior written authorization of the')
    $lines.Add(' * copyright holder.')
    $lines.Add(' */')
    $lines.Add('')
    $lines.Add('#ifndef MYLIFEOS_VAULT_UNICODE_TABLES_H')
    $lines.Add('#define MYLIFEOS_VAULT_UNICODE_TABLES_H')
    $lines.Add('')
    $lines.Add('#include <stdint.h>')
    $lines.Add('')
    $lines.Add('typedef struct {')
    $lines.Add('    uint32_t first;')
    $lines.Add('    uint32_t last;')
    $lines.Add('    int32_t delta;')
    $lines.Add('} MylifeosUcd15LowerRange;')
    $lines.Add('')
    $lines.Add('typedef struct {')
    $lines.Add('    uint32_t cp;')
    $lines.Add('    uint32_t out[2];')
    $lines.Add('    uint32_t count;')
    $lines.Add('} MylifeosUcd15LowerExpansion;')
    $lines.Add('')
    $lines.Add('/* 单码点映射（仅非恒等项，按 first 升序且区间互不重叠） */')
    $lines.Add('static const MylifeosUcd15LowerRange g_mylifeos_ucd15_lower_ranges[] = {')
    foreach ($r in $runs) { $lines.Add($r) }
    $lines.Add('};')
    $lines.Add('static const uint32_t g_mylifeos_ucd15_lower_range_count =')
    $lines.Add(('    (uint32_t)(sizeof(g_mylifeos_ucd15_lower_ranges) / sizeof(g_mylifeos_ucd15_lower_ranges[0]));' ))
    $lines.Add('')
    $lines.Add('/* 无条件单码点展开为多码点的例外（固定 Unicode 15.0 仅 U+0130） */')
    $lines.Add('static const MylifeosUcd15LowerExpansion g_mylifeos_ucd15_lower_expansions[] = {')
    foreach ($e in $exps) { $lines.Add($e) }
    $lines.Add('};')
    $lines.Add('static const uint32_t g_mylifeos_ucd15_lower_expansion_count =')
    $lines.Add('    (uint32_t)(sizeof(g_mylifeos_ucd15_lower_expansions) / sizeof(g_mylifeos_ucd15_lower_expansions[0]));')
    $lines.Add('')
    $lines.Add('#endif')
    $lines.Add('')

    $text = ($lines -join "`n")
    if ($Check) {
        if (-not (Test-Path -LiteralPath $TargetPath -PathType Leaf)) { throw "缺少已生成表文件：$TargetPath" }
        $existing = [IO.File]::ReadAllText($TargetPath)
        if ($existing -cne $text) { throw 'vault_unicode_tables.h 与固定 Unicode 15.0.0 UCD 生成结果不一致，请运行 scripts/build-vault-tables.ps1 重新生成。' }
        Write-Host ('Unicode 15.0 小写表可复现校验通过：区间 ' + $runs.Count + '，展开 ' + $exps.Count)
    } else {
        [IO.File]::WriteAllText($TargetPath, $text, [Text.UTF8Encoding]::new($false))
        Write-Host ('已生成 vault_unicode_tables.h：区间 ' + $runs.Count + '，展开 ' + $exps.Count + '，SHA-256=' + (Get-FileHash -Algorithm SHA256 -LiteralPath $TargetPath).Hash.ToLowerInvariant())
    }
} finally {
    if ($tempDir) {
        $full = [IO.Path]::GetFullPath($tempDir).TrimEnd('\')
        $tempBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
        if ($full.StartsWith($tempBase, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $full) -like 'mylifeos-vault-ucd-*') {
            Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
