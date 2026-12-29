$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot '..\enable-main-protection.ps1')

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

$script:MockGhCalls = [System.Collections.Generic.List[string]]::new()
$script:MockWriteBodies = [System.Collections.Generic.List[string]]::new()
$script:MockRulesets = @()
$script:MockDetails = @{}
$script:MockClassic = $null
$script:MockClassicMode = 'missing'
$script:MockNextId = 100

function Reset-MockState {
    $script:MockGhCalls = [System.Collections.Generic.List[string]]::new()
    $script:MockWriteBodies = [System.Collections.Generic.List[string]]::new()
    $script:MockRulesets = @()
    $script:MockDetails = @{}
    $script:MockClassic = $null
    $script:MockClassicMode = 'missing'
}

function ConvertTo-JsonResponse($Value) {
    return [pscustomobject]@{ ExitCode = 0; Output = (ConvertTo-Json -InputObject $Value -Depth 30 -Compress) }
}

function Invoke-GhCli([string[]]$Arguments) {
    $joined = $Arguments -join ' '
    $script:MockGhCalls.Add($joined)
    if ($Arguments[0] -eq 'repo' -and $Arguments[1] -eq 'view') {
        return [pscustomobject]@{ ExitCode = 0; Output = "octo/test`n" }
    }
    if ($Arguments[0] -ne 'api') { throw "Mock 未预期的 gh 调用：$joined" }
    $mIdx = [Array]::IndexOf($Arguments, '--method')
    if ($mIdx -lt 0 -or $mIdx + 2 -ge $Arguments.Count) { throw "Mock 参数异常：$joined" }
    $method = $Arguments[$mIdx + 1]
    $path = $Arguments[$mIdx + 2]

    if ($method -eq 'GET') {
        if ($path.StartsWith('repos/octo/test/rulesets?')) {
            $list = if ($null -eq $script:MockRulesets) { @() } else { @($script:MockRulesets) }
            return ConvertTo-JsonResponse $list
        }
        if ($path -match '^repos/octo/test/branches/[^/]+/protection$') {
            if ($script:MockClassicMode -eq 'forbidden') { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Resource not accessible by integration (HTTP 403)' } }
            if ($script:MockClassicMode -eq 'ok' -and $script:MockClassic) { return ConvertTo-JsonResponse $script:MockClassic }
            return [pscustomobject]@{ ExitCode = 1; Output = '{"message":"Branch not protected"} gh: Branch not protected (HTTP 404)' }
        }
        if ($path -match '^repos/octo/test/rulesets/(\d+)$') {
            $id = [int]$Matches[1]
            if ($script:MockDetails.ContainsKey($id)) { return ConvertTo-JsonResponse $script:MockDetails[$id] }
            return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Not Found (HTTP 404)' }
        }
        throw "Mock 未预期的 GET 路径：$path"
    }

    # 所有写请求必须落在 rulesets 端点上，任何 branches/protection 或 DELETE 写入直接让测试失败。
    if ($method -notin @('POST', 'PUT') -or $path -notmatch '^repos/octo/test/rulesets(/[0-9]+)?$') {
        throw "Mock 捕获到违规写请求：$method $path"
    }
    $inIdx = [Array]::IndexOf($Arguments, '--input')
    if ($inIdx -lt 0) { throw '写请求缺少 --input JSON 文件' }
    $inputFile = $Arguments[$inIdx + 1]
    $rawBody = [IO.File]::ReadAllText($inputFile)
    $script:MockWriteBodies.Add("$method $path " + $rawBody)
    $obj = $rawBody | ConvertFrom-Json

    if ($method -eq 'POST') {
        $script:MockNextId++
        $id = $script:MockNextId
        $obj | Add-Member -NotePropertyName id -NotePropertyValue $id -Force
        $obj | Add-Member -NotePropertyName source_type -NotePropertyValue 'Repository' -Force
        $obj | Add-Member -NotePropertyName source -NotePropertyValue 'octo/test' -Force
        $script:MockDetails[$id] = $obj
        $script:MockRulesets = @($script:MockRulesets) + @([pscustomobject]@{ id = $id; name = $obj.name; source_type = 'Repository'; source = 'octo/test'; enforcement = $obj.enforcement })
        return ConvertTo-JsonResponse ([pscustomobject]@{ id = $id })
    } else {
        $id = [int]($path -replace '.*/rulesets/', '')
        if (-not $script:MockDetails.ContainsKey($id)) { return [pscustomobject]@{ ExitCode = 1; Output = 'gh: Not Found (HTTP 404)' } }
        $obj | Add-Member -NotePropertyName id -NotePropertyValue $id -Force
        $obj | Add-Member -NotePropertyName source_type -NotePropertyValue 'Repository' -Force
        $obj | Add-Member -NotePropertyName source -NotePropertyValue 'octo/test' -Force
        $script:MockDetails[$id] = $obj
        foreach ($r in $script:MockRulesets) { if ($r.id -eq $id) { $r.enforcement = $obj.enforcement; $r.name = $obj.name } }
        return ConvertTo-JsonResponse ([pscustomobject]@{ id = $id })
    }
}

# 1. Payload 结构严格符合 GitHub Rulesets OpenAPI 必填字段。
$body = New-BranchRulesetBody 'main' 'ci-windows-required' 'mylifeos-main-pr-required' 'active'
Assert-True ($body.target -eq 'branch' -and $body.enforcement -eq 'active') 'ruleset 基本字段'
Assert-True ($body.bypass_actors.Count -eq 0 -and $body.conditions.ref_name.include[0] -eq 'refs/heads/main' -and $body.conditions.ref_name.exclude.Count -eq 0) 'conditions / bypass'
$prParams = $body.rules[0].parameters
foreach ($reqKey in 'dismiss_stale_reviews_on_push', 'require_code_owner_review', 'require_last_push_approval', 'required_approving_review_count', 'required_review_thread_resolution') {
    Assert-True ($prParams.PSObject.Properties.Name -contains $reqKey -or $prParams.Contains($reqKey)) "缺少 pull_request 必填参数 $reqKey"
}
Assert-True ($prParams['required_approving_review_count'] -eq 0 -or $prParams.required_approving_review_count -eq 0) '单人仓库审批数应为 0'
$rscParams = $body.rules[1].parameters
Assert-True ($rscParams['strict_required_status_checks_policy'] -eq $true -and $rscParams['required_status_checks'][0]['context'] -eq 'ci-windows-required' -and $rscParams['required_status_checks'][0]['integration_id'] -eq 15368) 'required check 参数不正确'

# 2. 默认预览绝不写远端；同名组织规则集不被修改。
Reset-MockState
$script:MockRulesets = @([pscustomobject]@{ id = 5; name = 'mylifeos-main-pr-required'; source_type = 'Organization'; source = 'octo-org'; enforcement = 'active' })
$preview = Invoke-MainProtection -Repo 'octo/test' -RulesetName 'mylifeos-main-pr-required' | Out-Null
$plan = Get-MainProtectionPlan -Repo 'octo/test'
Assert-True ($plan.action -eq 'create' -and $plan.method -eq 'POST') '组织同名规则集不应阻止仓库新建，且不应触碰 id=5'
Assert-True ($script:MockWriteBodies.Count -eq 0) '预览模式不得产生任何写请求'
foreach ($c in $script:MockGhCalls) { Assert-True ($c -notmatch '--method (POST|PUT|DELETE|PATCH)') "预览含非 GET 调用：$c" }

# 3. -Apply 新建一次后幂等（第二次 -Apply 零写入）。
$script:MockWriteBodies.Clear()
$null = Invoke-MainProtection -Repo 'octo/test' -RulesetName 'mylifeos-main-pr-required' -Apply
Assert-True ($script:MockWriteBodies.Count -eq 1 -and $script:MockWriteBodies[0].StartsWith('POST repos/octo/test/rulesets ')) "新建应恰好一次 POST：$($script:MockWriteBodies -join ' | ')"
$null = Invoke-MainProtection -Repo 'octo/test' -RulesetName 'mylifeos-main-pr-required' -Apply
Assert-True ($script:MockWriteBodies.Count -eq 1) '第二次 -Apply 幂等，不应再写'

# 4. 只更新自己规则集；其他规则集与经典保护绝不触碰；经典保护审批警告透出。
$otherDetail = $body | ConvertTo-Json -Depth 20 | ConvertFrom-Json
$otherDetail.name = 'other-rules'
$otherDetail.rules[0].parameters.required_approving_review_count = 1
$script:MockRulesets = @($script:MockRulesets) + @([pscustomobject]@{ id = 77; name = 'other-rules'; source_type = 'Repository'; source = 'octo/test'; enforcement = 'active' })
$script:MockDetails[77] = $otherDetail
$script:MockClassicMode = 'ok'
$script:MockClassic = [pscustomobject]@{ required_pull_request_reviews = [pscustomobject]@{ required_approving_review_count = 1 } }
$before = $script:MockWriteBodies.Count
$updPlan = Get-MainProtectionPlan -Repo 'octo/test' -Enforcement 'evaluate'
Assert-True ($updPlan.action -eq 'update' -and $updPlan.endpoint -eq 'repos/octo/test/rulesets/101') "应只更新自己的规则集 id=101：$($updPlan.endpoint)"
Assert-True (@($updPlan.warnings | Where-Object { $_ -match 'other-rules|经典保护' }).Count -eq 2) '应提示既有审批规则叠加风险'
$null = Invoke-MainProtection -Repo 'octo/test' -RulesetName 'mylifeos-main-pr-required' -Enforcement 'evaluate' -Apply
Assert-True ($script:MockWriteBodies.Count -eq $before + 1) '更新只产生一次写请求'
Assert-True ($script:MockWriteBodies[$before].StartsWith('PUT repos/octo/test/rulesets/101 ')) '写请求目标必须是自己的规则集 id=101'
Assert-True ($otherDetail.enforcement -eq 'active') '其他规则集内存详情未被改写'

# 5. 歧义同名与 403 权限错误均失败关闭。
$script:MockRulesets = @($script:MockRulesets) + @([pscustomobject]@{ id = 102; name = 'mylifeos-main-pr-required'; source_type = 'Repository'; source = 'octo/test'; enforcement = 'active' })
Assert-Throws { Get-MainProtectionPlan -Repo 'octo/test' | Out-Null } '多个同名' '多同名规则集拒绝覆盖'
$script:MockRulesets = @($script:MockRulesets | Where-Object { $_.id -ne 102 })
$script:MockClassicMode = 'forbidden'
Assert-Throws { Get-MainProtectionPlan -Repo 'octo/test' | Out-Null } 'HTTP 403' '403 不得误判为未保护'

# 6. 真实子进程失败退出码（参数校验在发起 gh 网络请求前拦截）。
$scriptPath = (Resolve-Path (Join-Path $PSScriptRoot '..\enable-main-protection.ps1')).Path
$pwshExe = (Get-Command pwsh -ErrorAction Stop).Source
$out1 = & $pwshExe -NoProfile -File $scriptPath -Repo 'bad-repo-format' 2>&1 | Out-String
Assert-True ($LASTEXITCODE -eq 1 -and $out1 -match 'owner/name') "非法 repo 子进程退出码应为 1，实际 $LASTEXITCODE：$out1"
$out2 = & $pwshExe -NoProfile -File $scriptPath -Repo 'octo/test' -Branch 'bad..branch' 2>&1 | Out-String
Assert-True ($LASTEXITCODE -eq 1 -and $out2 -match '分支名不合法') "非法分支子进程退出码应为 1，实际 $LASTEXITCODE"

Write-Host 'PASS protection.test.ps1'
