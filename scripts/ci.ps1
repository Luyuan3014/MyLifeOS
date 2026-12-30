[CmdletBinding()]
param(
    [string]$ArtifactDir = '',
    [string]$PkgCacheDir = '',
    [switch]$SkipSetup,
    [string[]]$StageFilter = @()
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$CiRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$CiStageNames = @('environment', 'ui-deps', 'typecheck', 'build', 'core-tests', 'bridge-tests', 'self-tests', 'package')

function Invoke-NativeStep([string]$FilePath, [string[]]$Arguments, [string]$WorkingDir) {
    if (-not (Test-Path -LiteralPath $FilePath -PathType Leaf)) { throw "缺少可执行程序：$FilePath" }
    Push-Location $WorkingDir
    try {
        Write-Output ("+ " + $FilePath + " " + ($Arguments -join ' '))
        & $FilePath @Arguments 2>&1
        $rc = $LASTEXITCODE
        if ($rc -ne 0) { throw "命令失败（rc=$rc）：$FilePath $($Arguments -join ' ')" }
    } finally {
        Pop-Location
    }
}

function Reset-CiChildDir([string]$Path, [string]$AllowedParent, [string]$ExpectedLeaf) {
    $parentFull = [IO.Path]::GetFullPath($AllowedParent).TrimEnd('\')
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ((Split-Path -Parent $full) -ine $parentFull -or (Split-Path -Leaf $full) -cne $ExpectedLeaf) {
        throw "拒绝清理非预期 CI 子目录：$full"
    }
    if (Test-Path -LiteralPath $full) {
        if ((Get-Item -LiteralPath $full -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "拒绝清理重解析点：$full" }
        Remove-Item -LiteralPath $full -Recurse -Force
    }
    New-Item -ItemType Directory -Path $full -Force | Out-Null
}

function Invoke-CiStageRunner([array]$Stages, [string]$LogDir) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
    $records = [System.Collections.Generic.List[object]]::new()
    $stopRemaining = $false
    foreach ($stage in $Stages) {
        $stageName = [string]$stage['name']
        $relLog = "logs/$stageName.log"
        $logFull = Join-Path $LogDir "$stageName.log"
        if ($stopRemaining) {
            $records.Add([ordered]@{ name = $stageName; status = 'skipped'; duration_ms = 0; log = $relLog; error = $null })
            continue
        }
        $sw = [Diagnostics.Stopwatch]::StartNew()
        $err = $null
        $stageBody = $stage['run']
        try {
            & $stageBody *>&1 | Tee-Object -FilePath $logFull | Out-Null
        } catch {
            $err = $_.Exception.Message
            [IO.File]::AppendAllText($logFull, "`n[FAILED] $err`n", [Text.UTF8Encoding]::new($false))
        }
        $sw.Stop()
        if ($null -ne $err) {
            $stopRemaining = $true
            Write-Host "[$stageName] failed: $err"
            $records.Add([ordered]@{ name = $stageName; status = 'failed'; duration_ms = [int64]$sw.ElapsedMilliseconds; log = $relLog; error = $err })
        } else {
            Write-Host "[$stageName] passed ($([int64]$sw.ElapsedMilliseconds) ms)"
            $records.Add([ordered]@{ name = $stageName; status = 'passed'; duration_ms = [int64]$sw.ElapsedMilliseconds; log = $relLog; error = $null })
        }
    }
    return $records.ToArray()
}

function Write-CiReport([hashtable]$Report, [string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    New-Item -ItemType Directory -Path (Split-Path -Parent $full) -Force | Out-Null
    [IO.File]::WriteAllText($full, ($Report | ConvertTo-Json -Depth 10) + "`n", [Text.UTF8Encoding]::new($false))
}

function Get-CiStageSet([string]$Root, [string]$PwshExe, [string]$ReportDir, [string]$BundleDir, [string]$PkgCacheDir, [bool]$SkipSetup) {
    $setupScript = Join-Path $Root 'scripts\setup-windows.ps1'
    $filterRoot = $Root
    $filterPwsh = $PwshExe
    $filterReport = $ReportDir
    $filterBundle = $BundleDir
    $filterCache = $PkgCacheDir
    $filterSkipSetup = $SkipSetup

    return @(
        [ordered]@{
            name = 'environment'
            run = ({
                if (-not $filterSkipSetup) {
                    $setupArgs = @{ SummaryPath = (Join-Path $filterReport 'environment-summary.json') }
                    if ($filterCache) { $setupArgs['PkgCacheDir'] = $filterCache }
                    & $setupScript @setupArgs
                }
                $env:BLOOD_OFFLINE = '1'
                $env:BLOOD_TOOLCHAIN_AUTO = '0'
                Write-Output "environment ready; BLOOD_OFFLINE=$env:BLOOD_OFFLINE"
            }).GetNewClosure()
        },
        [ordered]@{
            name = 'ui-deps'
            run = ({
                $npmExe = Get-Command npm.cmd -ErrorAction Stop | Select-Object -First 1 -ExpandProperty Source
                Invoke-NativeStep $npmExe @('--prefix', 'ui', 'ci', '--ignore-scripts', '--no-audit', '--no-fund') $filterRoot
            }).GetNewClosure()
        },
        [ordered]@{
            name = 'typecheck'
            run = ({
                $nodeExe = Get-Command node.exe -ErrorAction Stop | Select-Object -First 1 -ExpandProperty Source
                Invoke-NativeStep $nodeExe @((Join-Path $filterRoot 'ui\node_modules\typescript\bin\tsc'), '--noEmit', '-p', (Join-Path $filterRoot 'ui\tsconfig.json')) $filterRoot
            }).GetNewClosure()
        },
        [ordered]@{
            name = 'build'
            run = ({
                Invoke-NativeStep $filterPwsh @('-NoProfile', '-File', (Join-Path $filterRoot 'scripts\build.ps1'), '-SkipUiInstall', '-SkipBloodChecks') $filterRoot
            }).GetNewClosure()
        },
        [ordered]@{
            name = 'core-tests'
            run = ({
                $bloodExe = if ($env:BLOOD_EXE) { $env:BLOOD_EXE } else { Join-Path $env:LOCALAPPDATA 'Blood\toolchains\v0.0.28\bin\blood.exe' }
                $env:BLOOD_OFFLINE = '1'
                $env:BLOOD_TOOLCHAIN_AUTO = '0'
                Invoke-NativeStep $bloodExe @('check', '--offline') $filterRoot
                Invoke-NativeStep $bloodExe @('test', '--offline') $filterRoot
            }).GetNewClosure()
        },
        [ordered]@{
            name = 'bridge-tests'
            run = ({
                Invoke-NativeStep $filterPwsh @('-NoProfile', '-File', (Join-Path $filterRoot 'scripts\verify-bridge.ps1'), '-ResultPath', (Join-Path $filterReport 'bridge-report.json')) $filterRoot
                Invoke-NativeStep $filterPwsh @('-NoProfile', '-File', (Join-Path $filterRoot 'scripts\verify-ai-bridge.ps1'), '-ResultPath', (Join-Path $filterReport 'ai-bridge-report.json')) $filterRoot
            }).GetNewClosure()
        },
        [ordered]@{
            name = 'self-tests'
            run = ({
                $nodeExe = Get-Command node.exe -ErrorAction Stop | Select-Object -First 1 -ExpandProperty Source
                foreach ($testName in @('ci-package.test.ps1', 'protection.test.ps1', 'version-release.test.ps1', 'publish-release.test.ps1')) {
                    Invoke-NativeStep $filterPwsh @('-NoProfile', '-File', (Join-Path $filterRoot "scripts\tests\$testName")) $filterRoot
                }
                foreach ($uiTest in @('shell.test.mjs', 'todayModel.test.mjs', 'archiveSelfTest.mjs', 'workViewSelfTest.mjs', 'jobMatchSelfTest.mjs', 'resumeSelfTest.mjs', 'planSelfTest.mjs', 'planUiSelfTest.mjs', 'aiSelfTest.mjs')) {
                    Invoke-NativeStep $nodeExe @((Join-Path $filterRoot "ui\$uiTest")) $filterRoot
                }
            }).GetNewClosure()
        },
        [ordered]@{
            name = 'package'
            run = ({
                Invoke-NativeStep $filterPwsh @('-NoProfile', '-File', (Join-Path $filterRoot 'scripts\package-release.ps1'), '-RootDir', $filterRoot, '-DistDir', (Join-Path $filterRoot 'dist'), '-OutDir', $filterBundle) $filterRoot
            }).GetNewClosure()
        }
    )
}

function Invoke-MylifeosCi([string]$Root, [string]$ArtifactDir, [string]$PkgCacheDir = '', [bool]$SkipSetup = $false, [string[]]$StageFilter = @()) {
    $artifactFull = [IO.Path]::GetFullPath($ArtifactDir)
    New-Item -ItemType Directory -Path $artifactFull -Force | Out-Null
    $reportDir = Join-Path $artifactFull 'reports'
    $logDir = Join-Path $artifactFull 'logs'
    $bundleDir = Join-Path $artifactFull 'bundle'
    Reset-CiChildDir $reportDir $artifactFull 'reports'
    Reset-CiChildDir $logDir $artifactFull 'logs'
    Reset-CiChildDir $bundleDir $artifactFull 'bundle'
    $reportPath = Join-Path $artifactFull 'ci-report.json'

    $startedAt = (Get-Date).ToUniversalTime().ToString('o')
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $fatalError = $null
    $records = @()
    $passed = $false
    try {
        $allStages = @(Get-CiStageSet $Root (Get-Command pwsh -ErrorAction Stop).Source $reportDir $bundleDir $PkgCacheDir $SkipSetup)
        $allNames = @($allStages | ForEach-Object { $_.name })
        foreach ($requested in $StageFilter) {
            if ($allNames -notcontains $requested) { throw "未知阶段筛选名称：$requested（可选：$($allNames -join ', ')）" }
        }
        $selected = @($allStages | Where-Object { $StageFilter.Count -eq 0 -or $StageFilter -contains $_.name })
        $records = @(Invoke-CiStageRunner $selected $logDir)
        $failedCount = @($records | Where-Object { $_.status -eq 'failed' }).Count
        $passed = ($failedCount -eq 0 -and $records.Count -eq $selected.Count)
    } catch {
        $fatalError = $_.Exception.Message
        Write-Host "ci orchestration failed: $fatalError"
        if ($records.Count -eq 0) {
            $records = @([ordered]@{ name = 'orchestration'; status = 'failed'; duration_ms = 0; log = $null; error = $fatalError })
        }
        $passed = $false
    } finally {
        $sw.Stop()
        $failedRow = @($records | Where-Object { $_.status -eq 'failed' }) | Select-Object -First 1
        $failedStage = if ($failedRow) { $failedRow.name } else { $null }
        $pkgRow = @($records | Where-Object { $_.name -eq 'package' }) | Select-Object -First 1
        $zipFiles = @()
        if ($pkgRow -and $pkgRow.status -eq 'passed' -and (Test-Path -LiteralPath $bundleDir)) {
            $zipFiles = @(Get-ChildItem -LiteralPath $bundleDir -Filter 'MyLifeOS-v*-windows-x64.zip' -File)
        }
        $bundleInfo = $null
        if ($zipFiles.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $bundleDir 'SHA256SUMS.txt') -PathType Leaf)) {
            $bundleInfo = [ordered]@{ zip = "bundle/$($zipFiles[0].Name)"; sha256sums = 'bundle/SHA256SUMS.txt' }
        }
        $productVersion = $null
        try {
            $pkgText = [IO.File]::ReadAllText((Join-Path $Root 'package.blood'))
            if ($pkgText -match '(?m)^\s*version:\s*"(\d+\.\d+\.\d+)"\s*$') { $productVersion = $Matches[1] }
        } catch {}
        $report = [ordered]@{
            schema = 1
            product = 'MyLifeOS'
            version = $productVersion
            passed = $passed
            failed_stage = $failedStage
            fatal_error = $fatalError
            started_at = $startedAt
            finished_at = (Get-Date).ToUniversalTime().ToString('o')
            duration_ms = [int64]$sw.ElapsedMilliseconds
            selected_stages = @($records | ForEach-Object { $_.name })
            stage_filter = @($StageFilter)
            github = [ordered]@{
                actions = [bool]$env:GITHUB_ACTIONS
                event_name = $env:GITHUB_EVENT_NAME
                ref_name = $env:GITHUB_REF_NAME
                sha = $env:GITHUB_SHA
                run_id = $env:GITHUB_RUN_ID
                run_attempt = $env:GITHUB_RUN_ATTEMPT
            }
            bundle = $bundleInfo
            stages = $records
        }
        Write-CiReport $report $reportPath
        Write-Host ("CI report: {0} (passed={1})" -f $reportPath, $passed)
    }
    return $passed
}

if ($MyInvocation.InvocationName -ne '.') {
    $defaultArtifact = if ($ArtifactDir) { $ArtifactDir } else { Join-Path $CiRoot 'artifacts' }
    $ok = Invoke-MylifeosCi -Root $CiRoot -ArtifactDir $defaultArtifact -PkgCacheDir $PkgCacheDir -SkipSetup ([bool]$SkipSetup) -StageFilter $StageFilter
    if ($ok) { exit 0 } else { exit 1 }
}
