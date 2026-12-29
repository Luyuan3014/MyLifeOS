$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$TestRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $TestRoot 'scripts\ci.ps1')
. (Join-Path $TestRoot 'scripts\package-release.ps1')

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw "断言失败：$Message" }
}

function Assert-Throws([scriptblock]$Action, [string]$ExpectedPattern, [string]$Label) {
    $threw = $false
    $msg = ''
    try { & $Action | Out-Null } catch { $threw = $true; $msg = $_.Exception.Message }
    Assert-True $threw "$Label 应当失败"
    if ($ExpectedPattern) { Assert-True ($msg -match $ExpectedPattern) "$Label 错误应匹配 $ExpectedPattern，实际：$msg" }
}

function Remove-CiPkgTestDir([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return }
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ($full.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $full).StartsWith('mylifeos-cipkg-test-')) {
        Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Write-ManifestForDist([string]$DistDir, [string]$Version) {
    $entries = foreach ($rel in (Get-ExpectedDistFiles | Where-Object { $_ -ne 'manifest.json' })) {
        $full = Join-Path $DistDir $rel.Replace('/', '\')
        [ordered]@{
            path = $rel
            size = (Get-Item -LiteralPath $full).Length
            sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $full).Hash.ToLowerInvariant()
        }
    }
    $manifest = [ordered]@{ product = 'MyLifeOS'; version = $Version; files = @($entries) }
    [IO.File]::WriteAllText((Join-Path $DistDir 'manifest.json'), ($manifest | ConvertTo-Json -Depth 5) + "`n", [Text.UTF8Encoding]::new($false))
}

function Rebuild-ZipWithSums([string]$StageDir, [string]$ZipPath, [string]$SumsPath) {
    if ([IO.File]::Exists($ZipPath)) { [IO.File]::Delete($ZipPath) }
    [IO.Compression.ZipFile]::CreateFromDirectory($StageDir, $ZipPath, [IO.Compression.CompressionLevel]::Optimal, $false)
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $ZipPath).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($SumsPath, "$hash  $(Split-Path -Leaf $ZipPath)`n", [Text.UTF8Encoding]::new($false))
}

$work = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-cipkg-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
    # 1. 阶段执行器：失败阶段之后的阶段标 skipped，绝不执行，并保留日志与错误。
    $stageLogs = Join-Path $work 'stage-logs'
    $marker = Join-Path $work 'should-not-exist.txt'
    $fakeStages = @(
        [ordered]@{ name = 'first'; run = { Write-Output 'first stage output' } },
        [ordered]@{ name = 'second'; run = { Invoke-NativeStep (Get-Command pwsh).Source @('-NoProfile', '-Command', 'Write-Error "boom-native"; exit 7') $work } },
        [ordered]@{ name = 'third'; run = { [IO.File]::WriteAllText($marker, 'bad') } }
    )
    $records = @(Invoke-CiStageRunner $fakeStages $stageLogs)
    Assert-True ($records.Count -eq 3) '阶段记录数量'
    Assert-True ($records[0].status -eq 'passed' -and $records[1].status -eq 'failed' -and $records[2].status -eq 'skipped') "阶段状态序列错误：$($records.status -join ',')"
    Assert-True (-not (Test-Path -LiteralPath $marker)) '失败后的阶段不得执行'
    Assert-True ($records[1].error -match 'rc=7') "失败原因应包含退出码：$($records[1].error)"
    $log2 = Get-Content -LiteralPath (Join-Path $stageLogs 'second.log') -Raw -Encoding utf8
    Assert-True ($log2 -match 'boom-native' -and $log2 -match '\[FAILED\]') '失败日志应包含子进程输出与失败原因'
    $stageReportPath = Join-Path $work 'stage-report.json'
    Write-CiReport ([ordered]@{ passed = $false; failed_stage = $records[1].name; stages = $records }) $stageReportPath
    $parsedStageReport = Get-Content -LiteralPath $stageReportPath -Raw -Encoding utf8 | ConvertFrom-Json
    Assert-True (-not $parsedStageReport.passed -and $parsedStageReport.failed_stage -eq 'second') '报告 JSON 字段正确'

    # 2. ci.ps1 真实子进程退出码：未知阶段筛选非零退出且产出 JSON；package 阶段读空目录失败且不产出 bundle。
    $pwshExe = (Get-Command pwsh -ErrorAction Stop).Source
    $ciScript = Join-Path $TestRoot 'scripts\ci.ps1'
    $badArt1 = Join-Path $work 'ci-bad-filter'
    & $pwshExe -NoProfile -File $ciScript -SkipSetup -ArtifactDir $badArt1 -StageFilter no-such-stage *> $null
    Assert-True ($LASTEXITCODE -ne 0) '未知阶段筛选必须非零退出'
    $r1 = Get-Content -LiteralPath (Join-Path $badArt1 'ci-report.json') -Raw -Encoding utf8 | ConvertFrom-Json
    Assert-True (-not $r1.passed -and $null -eq $r1.bundle -and $r1.fatal_error -match '未知阶段') '失败报告必须包含原因且 bundle 为空'

    # 单阶段过滤通过时报告 passed 必须为 true 且进程退出 0（防 if 单元素解包把 Count 算成哈希表键数）
    $okFilterArt = Join-Path $work 'ci-ok-filter'
    & $pwshExe -NoProfile -File $ciScript -SkipSetup -ArtifactDir $okFilterArt -StageFilter environment *> $null
    Assert-True ($LASTEXITCODE -eq 0) '单阶段过滤通过时 ci.ps1 必须退出 0'
    $rf = Get-Content -LiteralPath (Join-Path $okFilterArt 'ci-report.json') -Raw -Encoding utf8 | ConvertFrom-Json
    Assert-True ($rf.passed -and @($rf.stages).Count -eq 1 -and $rf.stages[0].status -eq 'passed') '单阶段过滤通过时报告 passed 必须为 true'

    $badRoot = Join-Path $work 'empty-root'
    New-Item -ItemType Directory -Path $badRoot -Force | Out-Null
    $badArt2 = Join-Path $work 'ci-bad-package'
    # 通过 StageFilter=package 读取不存在 dist 的 RootDir（子进程临时改名 PSScriptRoot 指向 scripts 所在仓库，故在脚本内复制最小文件验证 dist 缺失失败）。
    $miniScripts = Join-Path $badRoot 'scripts'
    New-Item -ItemType Directory -Path $miniScripts -Force | Out-Null
    Copy-Item -LiteralPath $ciScript -Destination (Join-Path $miniScripts 'ci.ps1')
    Copy-Item -LiteralPath (Join-Path $TestRoot 'scripts\package-release.ps1') -Destination (Join-Path $miniScripts 'package-release.ps1')
    Copy-Item -LiteralPath (Join-Path $TestRoot 'package.blood') -Destination (Join-Path $badRoot 'package.blood')
    & $pwshExe -NoProfile -File (Join-Path $miniScripts 'ci.ps1') -SkipSetup -ArtifactDir $badArt2 -StageFilter package *> $null
    Assert-True ($LASTEXITCODE -ne 0) '缺少 dist 时 package 阶段必须非零退出'
    $r2 = Get-Content -LiteralPath (Join-Path $badArt2 'ci-report.json') -Raw -Encoding utf8 | ConvertFrom-Json
    Assert-True (-not $r2.passed -and $r2.failed_stage -eq 'package' -and $null -eq $r2.bundle) "package 失败报告字段错误：$($r2 | ConvertTo-Json -Depth 5)"
    Assert-True (@(Get-ChildItem -LiteralPath (Join-Path $badArt2 'bundle') -File -ErrorAction SilentlyContinue).Count -eq 0) '失败 bundle 目录不得残留 zip'

    # 3. 真实第三方许可收集（构建后依赖齐全）。
    $realLicDir = Join-Path $work 'real-licenses'
    Copy-ThirdPartyLicenses $TestRoot $realLicDir
    $realLicFiles = @(Get-ChildItem -LiteralPath $realLicDir -File)
    Assert-True ($realLicFiles.Count -eq 11 -and @($realLicFiles | Where-Object { $_.Length -le 0 }).Count -eq 0) "真实许可文件应 11 份非空，实际 $($realLicFiles.Count)"
    Assert-True ((Get-Content -LiteralPath (Join-Path $realLicDir 'font-jura-OFL.txt') -Raw) -match 'SIL Open Font License') 'Jura OFL 许可内容'

    # 4. 合成产物打包、解压清单、内外层哈希与失败路径。
    $fxRoot = Join-Path $work 'fx-root'
    $fxDist = Join-Path $fxRoot 'dist'
    New-Item -ItemType Directory -Path (Join-Path $fxDist 'ui\dist') -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $fxRoot 'package.blood'), 'Package {' + "`n" + '    version: "0.2.1"' + "`n" + '}' + "`n", [Text.UTF8Encoding]::new($false))
    Copy-Item -LiteralPath (Join-Path $TestRoot 'THIRD_PARTY_NOTICES.md') -Destination (Join-Path $fxRoot 'THIRD_PARTY_NOTICES.md')
    $fixtures = [ordered]@{
        'MyLifeOS.exe' = 'fake exe bytes'
        'webview_core.dll' = 'fake dll bytes'
        '档案格式.md' = '# 虚构格式说明'
        'ui/dist/app.js' = 'console.log("fixture");'
        'ui/dist/index.html' = '<html>fixture</html>'
        'ui/dist/style.css' = 'body{}'
    }
    foreach ($k in $fixtures.Keys) {
        [IO.File]::WriteAllText((Join-Path $fxDist $k.Replace('/', '\')), $fixtures[$k], [Text.UTF8Encoding]::new($false))
    }
    Write-ManifestForDist $fxDist '0.2.1'
    $licFix = Join-Path $work 'lic-fixtures'
    New-Item -ItemType Directory -Path $licFix -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $licFix 'react-LICENSE.txt'), 'MIT fixture license', [Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $licFix 'font-OFL.txt'), 'OFL fixture license', [Text.UTF8Encoding]::new($false))

    $outOk = Join-Path $work 'out-ok'
    $pkgScript = Join-Path $TestRoot 'scripts\package-release.ps1'
    & $pwshExe -NoProfile -File $pkgScript -RootDir $fxRoot -DistDir $fxDist -OutDir $outOk -LicenseDir $licFix -ExpectedVersion '0.2.1' *> $null
    Assert-True ($LASTEXITCODE -eq 0) "合成产物打包应退出 0：$LASTEXITCODE"
    $okZip = Join-Path $outOk 'MyLifeOS-v0.2.1-windows-x64.zip'
    $okSums = Join-Path $outOk 'SHA256SUMS.txt'
    & $pwshExe -NoProfile -File $pkgScript -VerifyOnly -ZipPath $okZip -Sha256SumsPath $okSums -ExpectedVersion '0.2.1' *> $null
    Assert-True ($LASTEXITCODE -eq 0) 'VerifyOnly 正路径应退出 0'

    # 篡改 1：ZIP 外层字节被改但 SHA256SUMS 未改。
    $tamperDir = Join-Path $work 'tamper-zip'
    New-Item -ItemType Directory -Path $tamperDir -Force | Out-Null
    $tZip1 = Join-Path $tamperDir 'MyLifeOS-v0.2.1-windows-x64.zip'
    Copy-Item -LiteralPath $okZip -Destination $tZip1
    Copy-Item -LiteralPath $okSums -Destination (Join-Path $tamperDir 'SHA256SUMS.txt')
    [IO.File]::AppendAllText($tZip1, 'tamper')
    Assert-Throws { Assert-PortableBundle $tZip1 (Join-Path $tamperDir 'SHA256SUMS.txt') '0.2.1' } 'SHA-256' '外层哈希篡改'
    & $pwshExe -NoProfile -File $pkgScript -VerifyOnly -ZipPath $tZip1 -Sha256SumsPath (Join-Path $tamperDir 'SHA256SUMS.txt') -ExpectedVersion '0.2.1' *> $null
    Assert-True ($LASTEXITCODE -ne 0) 'VerifyOnly 对篡改 zip 必须非零退出'

    # 篡改 2：外层哈希同步更新但 ZIP 内文件与 manifest 不符。
    $extractStage = Join-Path $tamperDir 'inner-stage'
    [IO.Compression.ZipFile]::ExtractToDirectory($okZip, $extractStage)
    $appBytes = [IO.File]::ReadAllBytes((Join-Path $extractStage 'ui\dist\app.js'))
    $appBytes[0] = $appBytes[0] -bxor 1
    [IO.File]::WriteAllBytes((Join-Path $extractStage 'ui\dist\app.js'), $appBytes)
    $tZip2 = Join-Path $tamperDir 'inner.zip'
    $tSums2 = Join-Path $tamperDir 'inner-sums.txt'
    Rebuild-ZipWithSums $extractStage $tZip2 $tSums2
    # 重写 sums 文件名匹配 inner.zip（函数使用 ZipPath leaf，已满足）
    Assert-Throws { Assert-PortableBundle $tZip2 $tSums2 '0.2.1' } 'manifest 文件 SHA-256 不匹配' '内层 manifest 哈希校验'

    # 篡改 3：额外文件、目录跳转条目、版本不符。
    [IO.File]::WriteAllText((Join-Path $extractStage 'unexpected.txt'), 'x')
    Rebuild-ZipWithSums $extractStage $tZip2 $tSums2
    Assert-Throws { Assert-PortableBundle $tZip2 $tSums2 '0.2.1' } '非预期文件' '非预期根文件'
    Assert-Throws { Assert-PortableBundle $okZip $okSums '9.9.9' } 'product/version' '版本不一致'

    $slipDir = Join-Path $work 'zip-slip'
    New-Item -ItemType Directory -Path $slipDir -Force | Out-Null
    $slipZip = Join-Path $slipDir 'slip.zip'
    $za = [IO.Compression.ZipFile]::Open($slipZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $e = $za.CreateEntry('../evil.txt')
        $w = [IO.StreamWriter]::new($e.Open())
        try { $w.Write('evil') } finally { $w.Dispose() }
    } finally { $za.Dispose() }
    $slipSums = Join-Path $slipDir 'slip-sums.txt'
    $slipHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $slipZip).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($slipSums, "$slipHash  slip.zip`n", [Text.UTF8Encoding]::new($false))
    Assert-Throws { Assert-PortableBundle $slipZip $slipSums '0.2.1' } '非法|跳转' 'Zip Slip 条目必须拒绝'

    # 打包输入本身被改：必须在发布目录留下任何 zip 之前失败。
    [IO.File]::AppendAllText((Join-Path $fxDist 'webview_core.dll'), 'dirty')
    $failOut = Join-Path $work 'fail-out'
    & $pwshExe -NoProfile -File $pkgScript -RootDir $fxRoot -DistDir $fxDist -OutDir $failOut -LicenseDir $licFix -ExpectedVersion '0.2.1' *> $null
    Assert-True ($LASTEXITCODE -ne 0) 'dist 哈希不符打包必须非零退出'
    Assert-True (-not (Test-Path -LiteralPath $failOut) -or @(Get-ChildItem -LiteralPath $failOut -Filter '*.zip' -File).Count -eq 0) '失败打包不得留下 zip'

    Write-Host 'PASS ci-package.test.ps1'
} finally {
    Remove-CiPkgTestDir $work
}
