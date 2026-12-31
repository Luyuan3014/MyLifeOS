[CmdletBinding()]
param(
    [switch]$SkipDeps,
    [string]$AndroidVectorsPath = (Join-Path $PSScriptRoot '..\android\mlv1-vectors.json'),
    [string]$UcdSourceDir = '',
    [switch]$PythonVerifier
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$PwshExe = (Get-Process -Id $PID).Path

function Resolve-LlvmBinTool([string]$Name) {
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) { return $cmd.Source }
    $probe = @()
    if ($env:LLVM_BIN) { $probe += (Join-Path $env:LLVM_BIN "$Name.exe") }
    $llvmBase = Join-Path $env:LOCALAPPDATA 'Programs\LLVM'
    if (Test-Path -LiteralPath $llvmBase -PathType Container) {
        $probe += @(Get-ChildItem -LiteralPath $llvmBase -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "bin\$Name.exe" })
    }
    $probe += "C:\Program Files\LLVM\bin\$Name.exe"
    foreach ($p in $probe) { if ($p -and (Test-Path -LiteralPath $p -PathType Leaf)) { return $p } }
    throw "找不到 $Name"
}

function Invoke-Captured([string]$FilePath, [string[]]$Arguments, [string]$WorkingDir, [string]$StdInText = $null) {
    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $FilePath
    foreach ($a in $Arguments) { $psi.ArgumentList.Add($a) }
    $psi.WorkingDirectory = $WorkingDir
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardInputEncoding = [Text.UTF8Encoding]::new($false)
    $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
    $proc = [Diagnostics.Process]::Start($psi)
    try {
        $outTask = $proc.StandardOutput.ReadToEndAsync()
        $errTask = $proc.StandardError.ReadToEndAsync()
        if ($null -ne $StdInText) { $proc.StandardInput.Write($StdInText) }
        $proc.StandardInput.Close()
        $proc.WaitForExit()
        $out = $outTask.GetAwaiter().GetResult()
        $err = $errTask.GetAwaiter().GetResult()
        return [ordered]@{ ExitCode = $proc.ExitCode; StdOut = $out; StdErr = $err }
    } finally {
        $proc.Dispose()
    }
}

function Assert-RunOk($Res, [string]$Label) {
    if ($Res.ExitCode -ne 0) {
        throw "$Label 失败（ExitCode=$($Res.ExitCode)）：`n$($Res.StdErr)`n$($Res.StdOut)"
    }
}

function ConvertFrom-Hex([string]$Hex) {
    $b = [byte[]]::new($Hex.Length / 2)
    for ($i = 0; $i -lt $b.Length; $i++) { $b[$i] = [Convert]::ToByte($Hex.Substring(2 * $i, 2), 16) }
    return $b
}

function ConvertTo-LowerHex([byte[]]$Bytes) {
    return [Convert]::ToHexString($Bytes).ToLowerInvariant()
}

function Get-HmacSha256([byte[]]$Key, [byte[]]$Data) {
    $h = [System.Security.Cryptography.HMACSHA256]::new($Key)
    try { return $h.ComputeHash($Data) } finally { $h.Dispose() }
}

function Compare-Bytes([byte[]]$A, [byte[]]$B) {
    if ($A.Length -ne $B.Length) { return $false }
    return (ConvertTo-LowerHex $A) -ceq (ConvertTo-LowerHex $B)
}

function Invoke-DotNetMlv1Verify([string]$VaultDir, [string]$RecoveryHex, [hashtable]$ExpectedMap) {
    $entries = @(Get-ChildItem -LiteralPath $VaultDir -Force)
    foreach ($e in $entries) {
        if ($e.PSIsContainer -or ($e.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw ".NET 独立验收：库根存在目录或重解析项：$($e.Name)"
        }
        if ($e.Name -cne 'vault.mlv' -and $e.Name -cnotmatch '^[0-9a-f]{64}\.enc$') {
            throw ".NET 独立验收：库根存在未知文件：$($e.Name)"
        }
    }
    $vb = [IO.File]::ReadAllBytes((Join-Path $VaultDir 'vault.mlv'))
    if ($vb.Length -lt 176 -or [Text.Encoding]::ASCII.GetString($vb, 0, 4) -cne 'MLV1') {
        throw '.NET 独立验收：vault.mlv 魔数或最小长度错误'
    }
    $n = ($vb[20] -shl 24) -bor ($vb[21] -shl 16) -bor ($vb[22] -shl 8) -bor $vb[23]
    $n = [uint32]$n
    if ($n -lt 1 -or $n -gt 100000 -or $vb.Length -ne (24 + 32 * [int64]$n + 120)) {
        throw ".NET 独立验收：vault.mlv 长度与 N=$n 不符（len=$($vb.Length)）"
    }
    for ($i = 1; $i -lt $n; $i++) {
        $prevOff = 24 + ($i - 1) * 32
        $curOff = 24 + $i * 32
        $cmp = 0
        for ($b = 0; $b -lt 32 -and $cmp -eq 0; $b++) {
            if ($vb[$prevOff + $b] -ne $vb[$curOff + $b]) { $cmp = [int]$vb[$prevOff + $b] - [int]$vb[$curOff + $b] }
        }
        if ($cmp -ge 0) { throw ".NET 独立验收：H 初始 ID 未严格升序" }
    }
    $hSize = 24 + 32 * [int]$n
    $salt = [byte[]]::new(16)
    [Array]::Copy($vb, 4, $salt, 0, 16)

    $rKey = ConvertFrom-Hex $RecoveryHex
    $aadSlot = [byte[]]::new($hSize + 1)
    [Array]::Copy($vb, 0, $aadSlot, 0, $hSize)
    $aadSlot[$hSize] = 0x52
    $slot2 = [byte[]]::new(60)
    [Array]::Copy($vb, $hSize + 60, $slot2, 0, 60)
    $mKey = [byte[]]::new(32)
    $aesR = [System.Security.Cryptography.AesGcm]::new($rKey, 16)
    try {
        $nonce2 = [byte[]]::new(12); [Array]::Copy($slot2, 0, $nonce2, 0, 12)
        $ct2 = [byte[]]::new(32); [Array]::Copy($slot2, 12, $ct2, 0, 32)
        $tag2 = [byte[]]::new(16); [Array]::Copy($slot2, 44, $tag2, 0, 16)
        $aesR.Decrypt($nonce2, $ct2, $tag2, $mKey, $aadSlot)
    } finally {
        $aesR.Dispose()
        [Array]::Clear($rKey, 0, $rKey.Length)
    }

    $kName = Get-HmacSha256 $mKey ([Text.Encoding]::ASCII.GetBytes('MLV1-name'))
    $aesM = [System.Security.Cryptography.AesGcm]::new($mKey, 16)
    $got = @{}
    $utf8Strict = [Text.UTF8Encoding]::new($false, $true)
    try {
        foreach ($f in (Get-ChildItem -LiteralPath $VaultDir -File | Where-Object Name -ne 'vault.mlv')) {
            $idHex = $f.Name.Substring(0, 64)
            $idBytes = ConvertFrom-Hex $idHex
            $aadObj = [byte[]]::new(52)
            [Array]::Copy([Text.Encoding]::ASCII.GetBytes('MLV1'), 0, $aadObj, 0, 4)
            [Array]::Copy($salt, 0, $aadObj, 4, 16)
            [Array]::Copy($idBytes, 0, $aadObj, 20, 32)
            $env = [IO.File]::ReadAllBytes($f.FullName)
            if ($env.Length -lt 44) { throw ".NET 独立验收：对象封包过短 $($f.Name)" }
            $ptLen = $env.Length - 28
            $pt = [byte[]]::new($ptLen)
            $nonce = [byte[]]::new(12); [Array]::Copy($env, 0, $nonce, 0, 12)
            $ct = [byte[]]::new($ptLen); [Array]::Copy($env, 12, $ct, 0, $ptLen)
            $tag = [byte[]]::new(16); [Array]::Copy($env, $env.Length - 16, $tag, 0, 16)
            $aesM.Decrypt($nonce, $ct, $tag, $pt, $aadObj)
            $sep = [Array]::IndexOf($pt, [byte]0)
            if ($sep -le 0) { throw ".NET 独立验收：对象明文缺路径分隔 0x00" }
            $pathBytes = [byte[]]::new($sep); [Array]::Copy($pt, 0, $pathBytes, 0, $sep)
            $rel = $utf8Strict.GetString($pathBytes)
            $idCalc = ConvertTo-LowerHex (Get-HmacSha256 $kName $pathBytes)
            if ($idCalc -cne $idHex) { throw ".NET 独立验收：复算 ID 与文件名不符：$rel" }
            $dataBytes = [byte[]]::new($pt.Length - $sep - 1)
            [Array]::Copy($pt, $sep + 1, $dataBytes, 0, $dataBytes.Length)
            [Array]::Clear($pt, 0, $pt.Length)
            if ($got.ContainsKey($rel)) { throw ".NET 独立验收：重复路径 $rel" }
            $got[$rel] = $dataBytes
        }
    } finally {
        $aesM.Dispose()
        [Array]::Clear($mKey, 0, $mKey.Length)
        [Array]::Clear($kName, 0, $kName.Length)
    }

    if ($got.Count -ne $ExpectedMap.Count) { throw ".NET 独立验收：条目数 $($got.Count) != 期望 $($ExpectedMap.Count)" }
    foreach ($k in $ExpectedMap.Keys) {
        if (-not $got.ContainsKey($k)) { throw ".NET 独立验收：缺少路径 $k" }
        if (-not (Compare-Bytes $got[$k] $ExpectedMap[$k])) { throw ".NET 独立验收：路径 $k 原始字节不匹配" }
    }
}

function Read-SourceFilesMap([string]$DirPath) {
    $map = @{}
    foreach ($f in (Get-ChildItem -LiteralPath $DirPath -File -Recurse)) {
        $rel = $f.FullName.Substring($DirPath.TrimEnd('\').Length).TrimStart('\') -replace '\\', '/'
        $map[$rel] = [IO.File]::ReadAllBytes($f.FullName)
    }
    return $map
}

$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-vault-test-' + [guid]::NewGuid().ToString('N'))
$runId = [guid]::NewGuid().ToString('N')
$extraA = Join-Path $Root "artifacts\vault-test-extra-$runId-a"
$extraB = Join-Path $Root "artifacts\vault-test-extra-$runId-b"
$swTotal = [Diagnostics.Stopwatch]::StartNew()
$failSummary = $null

try {
    New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

    $setupScript = Join-Path $Root 'scripts\setup-vault-deps.ps1'
    $tablesScript = Join-Path $Root 'scripts\build-vault-tables.ps1'
    $pwshPath = $PwshExe

    if (-not $SkipDeps) {
        Assert-RunOk (Invoke-Captured $pwshPath @('-NoProfile', '-File', $setupScript) $Root) 'setup-vault-deps.ps1 构建'
    }
    $argonLibDefault = Join-Path $Root 'native\vendor\argon2\x64\argon2.lib'
    $vaultLibDefault = Join-Path $Root 'native\vendor\vault\vault.lib'
    foreach ($lp in @($argonLibDefault, $vaultLibDefault)) {
        if (-not (Test-Path -LiteralPath $lp -PathType Leaf)) { throw "缺少库产物：$lp" }
    }
    $argonHash1 = (Get-FileHash -Algorithm SHA256 -LiteralPath $argonLibDefault).Hash.ToLowerInvariant()
    $vaultHash1 = (Get-FileHash -Algorithm SHA256 -LiteralPath $vaultLibDefault).Hash.ToLowerInvariant()

    Assert-RunOk (Invoke-Captured $pwshPath @('-NoProfile', '-File', $setupScript, '-ExtraLibDirs', "$extraA,$extraB") $Root) 'setup-vault-deps.ps1 -ExtraLibDirs'
    foreach ($ed in @($extraA, $extraB)) {
        foreach ($name in @('argon2.lib', 'vault.lib')) {
            $p = Join-Path $ed $name
            if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "-ExtraLibDirs 未输出：$p" }
            $h = (Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash.ToLowerInvariant()
            $want = if ($name -eq 'argon2.lib') { $argonHash1 } else { $vaultHash1 }
            if ($h -cne $want) { throw "-ExtraLibDirs 输出与默认构建不可复现（哈希不同）：$p" }
        }
    }
    Write-Host "setup-vault-deps -ExtraLibDirs 与跨运行字节可复现通过（argon2.lib=$argonHash1）"

    $badExtra = Invoke-Captured $pwshPath @('-NoProfile', '-File', $setupScript, '-ExtraLibDirs', '..\vault-escape-must-not-exist') $Root
    $outsidePath = Join-Path (Split-Path -Parent $Root) 'vault-escape-must-not-exist'
    if ($badExtra.ExitCode -eq 0 -or (Test-Path -LiteralPath $outsidePath)) {
        throw 'setup-vault-deps.ps1 未拒绝逃逸出仓库的 ExtraLibDirs'
    }
    Write-Host 'ExtraLibDirs 仓库外路径拒绝通过'

    # Unicode 表可复现 -Check 与 SHA-256 篡改拒绝
    $ucdDir = $null
    if ($UcdSourceDir) {
        $ucdDir = (Resolve-Path -LiteralPath $UcdSourceDir).Path
    } else {
        $ucdDir = Join-Path $tempRoot 'ucd'
        New-Item -ItemType Directory -Path $ucdDir -Force | Out-Null
        foreach ($fn in @('UnicodeData.txt', 'SpecialCasing.txt')) {
            Invoke-WebRequest -Uri "https://www.unicode.org/Public/15.0.0/ucd/$fn" -OutFile (Join-Path $ucdDir $fn) -UseBasicParsing -TimeoutSec 180
        }
    }
    Assert-RunOk (Invoke-Captured $pwshPath @('-NoProfile', '-File', $tablesScript, '-Check', '-SourceDir', $ucdDir) $Root) 'build-vault-tables.ps1 -Check'
    Write-Host 'Unicode 15.0 小写静态表可复现 -Check 通过'

    $badUcd = Join-Path $tempRoot 'ucd_tampered'
    New-Item -ItemType Directory -Path $badUcd -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $ucdDir 'UnicodeData.txt') -Destination (Join-Path $badUcd 'UnicodeData.txt')
    Copy-Item -LiteralPath (Join-Path $ucdDir 'SpecialCasing.txt') -Destination (Join-Path $badUcd 'SpecialCasing.txt')
    $udBadPath = Join-Path $badUcd 'UnicodeData.txt'
    $udBadBytes = [IO.File]::ReadAllBytes($udBadPath)
    $udBadBytes[100] = $udBadBytes[100] -bxor 0x01
    [IO.File]::WriteAllBytes($udBadPath, $udBadBytes)
    $badTableRun = Invoke-Captured $pwshPath @('-NoProfile', '-File', $tablesScript, '-Check', '-SourceDir', $badUcd) $Root
    if ($badTableRun.ExitCode -eq 0 -or ($badTableRun.StdErr + $badTableRun.StdOut) -notmatch 'SHA-256') {
        throw 'UCD 源文件被篡改 1 字节时生成脚本未按 SHA-256 拒绝'
    }
    Write-Host 'UCD 文件 SHA-256 篡改拒绝通过'

    # 编译并运行真实 Windows 自测（白盒内部 + 公开接口端到端）
    $clang = Resolve-LlvmBinTool 'clang'
    $selftestExe = Join-Path $tempRoot 'vault_selftest.exe'
    $vaultCArgs = @(
        '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror',
        '-finput-charset=UTF-8', '-fexec-charset=UTF-8', '-D_CRT_SECURE_NO_WARNINGS',
        "-I$(Join-Path $Root 'native')", "-I$(Join-Path $Root 'native\vendor\argon2\include')",
        (Join-Path $Root 'native\vault_selftest.c'), $argonLibDefault,
        '-lbcrypt', '-lnormaliz', '-lshell32', '-o', $selftestExe
    )
    Assert-RunOk (Invoke-Captured $clang $vaultCArgs $Root) 'clang 编译 vault_selftest.c'
    $swRun = [Diagnostics.Stopwatch]::StartNew()
    $selfRun = Invoke-Captured $selftestExe @() $Root
    $swRun.Stop()
    Assert-RunOk $selfRun 'vault_selftest.exe 运行'
    if ($selfRun.StdOut -notmatch 'SELFTEST SUMMARY: checks=(\d+) failures=0') {
        throw "自测输出缺少成功汇总：$($selfRun.StdOut) $($selfRun.StdErr)"
    }
    Write-Host ("原生 Windows 自测通过：" + ($selfRun.StdOut.Trim()) + "，耗时 $($swRun.ElapsedMilliseconds) ms（双轮全套）")

    # 生成独立验收 fixture：C 引擎写盘，.NET BCL 独立 AesGcm/HMACSHA256 验盘
    $guidePath = Join-Path $Root '档案格式.md'
    $guideBytes = [IO.File]::ReadAllBytes($guidePath)
    $fixtureDir = Join-Path $tempRoot 'fixture_run'
    New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
    $pwBytes = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(16)
    $password = ConvertTo-LowerHex $pwBytes
    [Array]::Clear($pwBytes, 0, $pwBytes.Length)
    $fxRes = Invoke-Captured $selftestExe @('--fixture', $fixtureDir, $guidePath) $Root ($password + "`n")
    $password = ''
    Assert-RunOk $fxRes 'fixture 生成'
    $fxLines = @($fxRes.StdOut -split "`r?`n" | Where-Object { $_.Trim().Length -gt 0 } | ForEach-Object { $_.Trim() })
    if ($fxLines.Count -lt 2 -or $fxLines[0].Length -ne 64 -or $fxLines[1].Length -ne 64) {
        throw 'fixture 输出恢复密钥行格式异常（数量不足或长度非 64）'
    }
    $recMigHex = $fxLines[0]
    $recNewHex = $fxLines[1]
    $plainSrcDir = Join-Path $fixtureDir 'plain_src'

    Invoke-DotNetMlv1Verify (Join-Path $fixtureDir 'vault_mig') $recMigHex (Read-SourceFilesMap $plainSrcDir)
    $expNew = @{}
    $expNew['档案格式.md'] = $guideBytes
    $expNew['0123456789abcdef.1.md'] = [IO.File]::ReadAllBytes((Join-Path $plainSrcDir '0123456789abcdef.1.md'))
    $expNew['bbbbbbbbbbbbbbbb.7.md'] = [IO.File]::ReadAllBytes((Join-Path $plainSrcDir '0123456789abcdef.3.md'))
    Invoke-DotNetMlv1Verify (Join-Path $fixtureDir 'vault_new') $recNewHex $expNew
    $recMigHex = ''
    $recNewHex = ''
    Write-Host '独立工具验收（.NET System.Security.Cryptography.AesGcm + HMACSHA256）解密 C 产出的迁移库与新建追加库，逐字节一致通过'

    # 真实 Android 跨端向量互通（外部文件只读，复原到临时目录）
    if ($AndroidVectorsPath -and (Test-Path -LiteralPath $AndroidVectorsPath -PathType Leaf)) {
        $v = Get-Content -LiteralPath $AndroidVectorsPath -Raw -Encoding utf8 | ConvertFrom-Json
        if ($v.vault_mlv_hex -cne ($v.header_h_hex + $v.wrap_password_hex + $v.wrap_recovery_hex)) {
            throw 'Android 向量 vault_mlv_hex 与 H + wraps 不一致'
        }
        $vecVaultDir = Join-Path $tempRoot 'android_vector_vault'
        New-Item -ItemType Directory -Path $vecVaultDir -Force | Out-Null
        [IO.File]::WriteAllBytes((Join-Path $vecVaultDir 'vault.mlv'), (ConvertFrom-Hex $v.vault_mlv_hex))
        $expVecMap = @{}
        $manifestMs = [IO.MemoryStream]::new()
        $allVecItems = @($v.initial_files) + @($v.appended_record)
        foreach ($it in $allVecItems) {
            if ($it.id_hex -isnot [string] -or $it.id_hex -cnotmatch '\A[0-9a-f]{64}\z') { throw 'Android 向量对象 ID 无效' }
            [IO.File]::WriteAllBytes((Join-Path $vecVaultDir ($it.id_hex + '.enc')), (ConvertFrom-Hex $it.envelope_hex))
            $expVecMap[$it.path] = ConvertFrom-Hex $it.raw_hex
            $pb = [Text.Encoding]::UTF8.GetBytes($it.path)
            $manifestMs.Write([BitConverter]::GetBytes([uint32]$pb.Length), 0, 4)
            $manifestMs.Write($pb, 0, $pb.Length)
            $manifestMs.Write([BitConverter]::GetBytes([uint64]$expVecMap[$it.path].Length), 0, 8)
            $manifestMs.Write($expVecMap[$it.path], 0, $expVecMap[$it.path].Length)
        }
        $manifestFile = Join-Path $tempRoot 'android_expected.bin'
        [IO.File]::WriteAllBytes($manifestFile, $manifestMs.ToArray())
        $manifestMs.Dispose()

        $beforeVecHashes = (Get-ChildItem -LiteralPath $vecVaultDir -File | Sort-Object Name | ForEach-Object { "$($_.Name)=$((Get-FileHash $_.FullName -Algorithm SHA256).Hash)" }) -join '|'
        $stdinCreds = ($v.password_utf8_hex + "`n" + $v.recovery_key_hex + "`n")
        $vecRun = Invoke-Captured $selftestExe @('--verify-vault', $vecVaultDir, $manifestFile) $Root $stdinCreds
        $stdinCreds = ''
        Assert-RunOk $vecRun 'Android 向量 C 双通道互通'
        if ($vecRun.StdOut -notmatch 'VECTOR_INTEROP: password=OK recovery=OK wrong_password=REJECTED objects=\d+') {
            throw "Android 向量互通输出异常：$($vecRun.StdOut)"
        }
        Invoke-DotNetMlv1Verify $vecVaultDir $v.recovery_key_hex $expVecMap
        $afterVecHashes = (Get-ChildItem -LiteralPath $vecVaultDir -File | Sort-Object Name | ForEach-Object { "$($_.Name)=$((Get-FileHash $_.FullName -Algorithm SHA256).Hash)" }) -join '|'
        if ($beforeVecHashes -ne $afterVecHashes) { throw '读取后复原的向量密文文件被改动' }
        Write-Host ("Android mlv1-vectors.json 跨端互通通过：" + $vecRun.StdOut.Trim() + "（含初始附件与追加历史逐字节匹配，.NET 独立解密亦一致，文件哈希未变）")
    } else {
        throw "缺少 Android 互通测试样本：$AndroidVectorsPath"
    }

    # Blood 0.0.28 extern service 链接 vendor 静态库验收（直接消费 setup-vault-deps.ps1 产出的 vault.lib + argon2.lib）
    $bloodExe = Join-Path $env:LOCALAPPDATA 'Blood\toolchains\v0.0.28\bin\blood.exe'
    if (Test-Path -LiteralPath $bloodExe -PathType Leaf) {
        $bpDir = Join-Path $tempRoot 'blood_pkg'
        $brunDir = Join-Path $tempRoot 'blood_run'
        New-Item -ItemType Directory -Path (Join-Path $bpDir 'vendor') -Force | Out-Null
        New-Item -ItemType Directory -Path $brunDir -Force | Out-Null
        Copy-Item -LiteralPath $vaultLibDefault -Destination (Join-Path $bpDir 'vendor\vault.lib') -Force
        Copy-Item -LiteralPath $argonLibDefault -Destination (Join-Path $bpDir 'vendor\argon2.lib') -Force

        $sigNames = @(
            'mylifeos_vault_create', 'mylifeos_vault_unlock_password',
            'mylifeos_vault_unlock_recovery', 'mylifeos_vault_migrate',
            'mylifeos_vault_close', 'mylifeos_vault_reload', 'mylifeos_vault_count',
            'mylifeos_vault_name', 'mylifeos_vault_data', 'mylifeos_vault_append',
            'mylifeos_vault_zero'
        )
        $symLines = ($sigNames | ForEach-Object { "            `"" + $_ + "`"," }) -join "`n"
        $pkgBlood = @"
Package {
    name: "vaultblood"
    entry: "vaultblood.main"
    version: "0.1.0"
    caps: []
    ffi: Ffi {
        symbols: [
$symLines
        ]
        windows: Link {
            lib_dirs: ["vendor"]
            libs: ["vault", "argon2", "bcrypt", "normaliz"]
        }
    }
}
"@
        $hdrText = [IO.File]::ReadAllText((Join-Path $Root 'native\vault.h'), [Text.Encoding]::UTF8)
        $mBlock = [regex]::Match($hdrText, '(?s) \*   pub shareable extern service VaultNative \{.*? \*   \}\r?\n')
        if (-not $mBlock.Success) { throw '无法从 vault.h 提取 VaultNative Blood 绑定块' }
        $svcBlood = (($mBlock.Value -split "`n") | Where-Object { $_ -match '^ \* ' } | ForEach-Object { ($_ -replace '^ \*   ', '') }) -join "`n"
        $mainBlood = @"
namespace vaultblood

$svcBlood

priv fn to_str(b: [u8]) -> str {
    match try std.text.from_utf8_slice(b) {
        .Ok(s) => s,
        .Err(_) => "",
    }
}

pub fn main() -> u8 {
    provide { VaultNative } {
        let pw = "blood虚构密码Pass123"
        let guide = "blood 虚构说明原始字节`n"
        let recA: [u8; 64] = [0u8; 64]
        let ha = VaultNative.create("empty_a", pw, guide, mut recA)
        if ha <= 0i64 { return 1u8 }
        if VaultNative.count(ha) != 1i64 { return 2u8 }
        let nb: [u8; 128] = [0u8; 128]
        let nn = VaultNative.name(ha, 0u64, mut nb)
        if nn <= 0i64 { return 3u8 }
        if to_str(nb[0..nn.to_u64()]) != "档案格式.md" { return 4u8 }
        if VaultNative.append(ha, "0123456789abcdef.1.md", "blood body v1") != 0i32 { return 5u8 }
        if VaultNative.append(ha, "0123456789abcdef.1.md", "blood body v2") != 80i32 { return 6u8 }
        if VaultNative.reload(ha) != 0i32 { return 7u8 }
        if VaultNative.count(ha) != 2i64 { return 8u8 }
        let recDup = VaultNative.unlock_password("empty_a", pw)
        if recDup <= 0i64 { return 9u8 }
        if VaultNative.close(recDup) != 0i32 { return 10u8 }
        if VaultNative.close(ha) != 0i32 { return 11u8 }

        let recView = VaultNative.unlock_recovery("empty_a", recA[0..64u64])
        if recView <= 0i64 { return 12u8 }
        if VaultNative.count(recView) != 2i64 { return 13u8 }
        if VaultNative.close(recView) != 0i32 { return 14u8 }

        let badPw = VaultNative.unlock_password("empty_a", "wrong password for blood test")
        if badPw != 0i64 - 51802i64 { return 15u8 }

        let recB: [u8; 64] = [0u8; 64]
        let hm = VaultNative.migrate("mig_src", "empty_b", pw, mut recB)
        if hm <= 0i64 { return 16u8 }
        if VaultNative.count(hm) != 4i64 { return 17u8 }
        let cnt = VaultNative.count(hm)
        let found = 0i32
        let i: u64 = 0u64
        while i < cnt.to_u64() {
            let nlen = VaultNative.name(hm, i, mut nb)
            if nlen > 0i64 && nlen < 128i64 {
                if to_str(nb[0..nlen.to_u64()]) == "0123456789abcdef.1.md" {
                    let db: [u8; 256] = [0u8; 256]
                    let dn = VaultNative.data(hm, i, mut db)
                    if dn > 0i64 && dn < 256i64 && to_str(db[0..dn.to_u64()]) == "Blood source body 1" { found = 1i32 }
                }
            }
            i = i + 1u64
        }
        if found != 1i32 { return 18u8 }
        let zbuf: [u8; 64] = [0u8; 64]
        if VaultNative.zero(mut zbuf) != 0i32 { return 19u8 }
        if VaultNative.close(hm) != 0i32 { return 20u8 }
        0u8
    }
}
"@
        [IO.File]::WriteAllText((Join-Path $bpDir 'package.blood'), $pkgBlood, [Text.UTF8Encoding]::new($false))
        [IO.File]::WriteAllText((Join-Path $bpDir 'main.blood'), $mainBlood, [Text.UTF8Encoding]::new($false))
        New-Item -ItemType Directory -Path (Join-Path $brunDir 'empty_a'), (Join-Path $brunDir 'empty_b'), (Join-Path $brunDir 'mig_src'), (Join-Path $brunDir 'mig_src\附件') -Force | Out-Null
        [IO.File]::WriteAllBytes((Join-Path $brunDir 'mig_src\档案格式.md'), [Text.Encoding]::UTF8.GetBytes("# Blood 虚构源说明`n"))
        [IO.File]::WriteAllBytes((Join-Path $brunDir 'mig_src\0123456789abcdef.1.md'), [Text.Encoding]::UTF8.GetBytes('Blood source body 1'))
        [IO.File]::WriteAllBytes((Join-Path $brunDir 'mig_src\0123456789abcdef.4.md'), [Text.Encoding]::UTF8.GetBytes('Blood source body v4'))
        [IO.File]::WriteAllBytes((Join-Path $brunDir 'mig_src\附件\blob.bin'), [byte[]]@(0, 1, 2, 0, 255, 128))

        $clangDir = Split-Path -Parent $clang
        $savedPath = $env:Path
        try {
            $env:Path = "$clangDir;$env:Path"
            Assert-RunOk (Invoke-Captured $bloodExe @('build', 'vaultblood.main', '--offline', '-o', 'blood_vault_test.exe') $bpDir) 'blood build vault.lib 链接验收'
        } finally {
            $env:Path = $savedPath
        }
        $bRun = Invoke-Captured (Join-Path $bpDir 'blood_vault_test.exe') @() $brunDir
        Assert-RunOk $bRun 'blood 调用 vault.lib 运行'
        Write-Host 'Blood 0.0.28 extern service 链接 vendor/vault.lib + argon2.lib 调用全部 11 个接口通过（含双通道解锁、防覆盖、迁移与遍历）'
    } else {
        Write-Host "跳过 Blood 静态库链接验收（未找到 Blood 0.0.28：$bloodExe）"
    }

    if ($PythonVerifier) {
        $venvDir = Join-Path $tempRoot 'py_venv'
        $pyExe = Get-Command python -ErrorAction Stop | Select-Object -First 1 -ExpandProperty Source
        Assert-RunOk (Invoke-Captured $pyExe @('-m', 'venv', $venvDir) $Root) 'python -m venv'
        $venvPy = Join-Path $venvDir 'Scripts\python.exe'
        Assert-RunOk (Invoke-Captured $venvPy @('-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--no-input', 'argon2-cffi==23.1.0') $Root) 'pip 安装固定版本 argon2-cffi'
        $pyScript = Join-Path $tempRoot 'verify_argon2.py'
        $pyCode = @'
import json, sys
from argon2.low_level import hash_secret_raw, Type
v = json.load(open(sys.argv[1], encoding="utf-8"))
pwd = bytes.fromhex(v["password_utf8_hex"])
salt = bytes.fromhex(v["salt_hex"])
k = hash_secret_raw(secret=pwd, salt=salt, time_cost=3, memory_cost=65536, parallelism=4, hash_len=32, type=Type.ID, version=19)
assert k.hex() == v["k_hex"], "argon2-cffi K mismatch"
print("python argon2-cffi KDF independent cross-check: OK")
'@
        [IO.File]::WriteAllText($pyScript, $pyCode, [Text.UTF8Encoding]::new($false))
        Assert-RunOk (Invoke-Captured $venvPy @($pyScript, $AndroidVectorsPath) $Root) 'python argon2-cffi 校验 KDF'
        Write-Host 'Python argon2-cffi==23.1.0 独立 Argon2id KDF 校验通过（与 Android 向量 k_hex 一致）'
    }

    $swTotal.Stop()
    Write-Host "VAULT ALL CHECKS PASSED (total $($swTotal.ElapsedMilliseconds) ms)"
} catch {
    $failSummary = $_.Exception.Message
    Write-Error $failSummary
} finally {
    foreach ($dir in @($extraA, $extraB)) {
        $full = [IO.Path]::GetFullPath($dir)
        $artRoot = [IO.Path]::GetFullPath((Join-Path $Root 'artifacts')).TrimEnd('\') + '\'
        if ($full.StartsWith($artRoot, [StringComparison]::OrdinalIgnoreCase) -and
            (Split-Path -Leaf $full) -like 'vault-test-extra-*' -and (Test-Path -LiteralPath $full)) {
            Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    $trFull = [IO.Path]::GetFullPath($tempRoot).TrimEnd('\')
    $tmpBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($trFull.StartsWith($tmpBase, [StringComparison]::OrdinalIgnoreCase) -and
        (Split-Path -Leaf $trFull) -like 'mylifeos-vault-test-*' -and (Test-Path -LiteralPath $trFull)) {
        Remove-Item -LiteralPath $trFull -Recurse -Force -ErrorAction SilentlyContinue
    }
}

if ($null -ne $failSummary) { exit 1 }
exit 0
