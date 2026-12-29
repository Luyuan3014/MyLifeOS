[CmdletBinding()]
param(
    [string]$Repo = '',
    [string]$Branch = 'main',
    [string]$RequiredCheck = 'ci-windows-required',
    [string]$RulesetName = 'mylifeos-main-pr-required',
    [ValidateSet('active', 'evaluate', 'disabled')]
    [string]$Enforcement = 'active',
    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$GitHubActionsIntegrationId = 15368

function Invoke-GhCli([string[]]$Arguments) {
    $ghCmd = Get-Command gh -ErrorAction Stop
    $raw = & $ghCmd.Source @Arguments 2>&1 | Out-String
    $code = $LASTEXITCODE
    return [pscustomobject]@{ ExitCode = $code; Output = $raw }
}

function Invoke-GhApiJson([string]$Method, [string]$Path, [string]$InputFile = '', [switch]$AllowNotFound) {
    $argsList = @('api', '--method', $Method, $Path)
    if ($InputFile) { $argsList += @('--input', $InputFile) }
    $result = Invoke-GhCli $argsList
    if ($result.ExitCode -ne 0) {
        if ($AllowNotFound -and $result.Output -match 'HTTP 404') { return $null }
        $msg = $result.Output.Trim()
        if ($msg.Length -gt 800) { $msg = $msg.Substring(0, 800) }
        throw "gh api $Method $Path 失败（rc=$($result.ExitCode)）：$msg"
    }
    $text = $result.Output.Trim()
    if (-not $text) { return $null }
    return ($text | ConvertFrom-Json)
}

function Assert-RepoAndBranch([string]$Repo, [string]$Branch, [string]$RequiredCheck, [string]$RulesetName) {
    if ($Repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw "仓库参数必须是 owner/name 格式：$Repo" }
    if ($Branch -notmatch '^[A-Za-z0-9._/-]+$' -or $Branch.Contains('..') -or $Branch.StartsWith('/') -or $Branch.EndsWith('/')) {
        throw "分支名不合法：$Branch"
    }
    foreach ($s in @($RequiredCheck, $RulesetName)) {
        if (-not $s -or $s -match '[\x00-\x1f]') { throw '规则集名称与 required check 名称不能为空或包含控制字符。' }
    }
}

function New-BranchRulesetBody([string]$Branch, [string]$RequiredCheck, [string]$RulesetName, [string]$Enforcement) {
    return [ordered]@{
        name = $RulesetName
        target = 'branch'
        enforcement = $Enforcement
        bypass_actors = @()
        conditions = [ordered]@{
            ref_name = [ordered]@{
                include = @("refs/heads/$Branch")
                exclude = @()
            }
        }
        rules = @(
            [ordered]@{
                type = 'pull_request'
                parameters = [ordered]@{
                    dismiss_stale_reviews_on_push = $false
                    require_code_owner_review = $false
                    require_last_push_approval = $false
                    required_approving_review_count = 0
                    required_review_thread_resolution = $false
                }
            },
            [ordered]@{
                type = 'required_status_checks'
                parameters = [ordered]@{
                    required_status_checks = @([ordered]@{ context = $RequiredCheck; integration_id = $GitHubActionsIntegrationId })
                    strict_required_status_checks_policy = $true
                }
            }
        )
    }
}

function Get-NormalizedRulesetSignature($BodyOrDetail) {
    $rules = @($BodyOrDetail.rules)
    $pr = $rules | Where-Object { $_.type -eq 'pull_request' } | Select-Object -First 1
    $rsc = $rules | Where-Object { $_.type -eq 'required_status_checks' } | Select-Object -First 1
    $inc = @($BodyOrDetail.conditions.ref_name.include | Sort-Object)
    $exc = @($BodyOrDetail.conditions.ref_name.exclude | Sort-Object)
    $ctx = @()
    $policy = $null
    if ($rsc) {
        $ctx = @($rsc.parameters.required_status_checks | ForEach-Object { "$($_.context)|$($_.integration_id)" } | Sort-Object)
        $policy = [bool]$rsc.parameters.strict_required_status_checks_policy
    }
    $prSig = $null
    if ($pr) {
        $prSig = [ordered]@{
            count = [int]$pr.parameters.required_approving_review_count
            code_owner = [bool]$pr.parameters.require_code_owner_review
            last_push = [bool]$pr.parameters.require_last_push_approval
            dismiss = [bool]$pr.parameters.dismiss_stale_reviews_on_push
            threads = [bool]$pr.parameters.required_review_thread_resolution
        }
    }
    return ([ordered]@{
        name = [string]$BodyOrDetail.name
        enforcement = [string]$BodyOrDetail.enforcement
        include = $inc
        exclude = $exc
        pr = $prSig
        contexts = $ctx
        strict_policy = $policy
    } | ConvertTo-Json -Depth 10 -Compress)
}

function Resolve-TargetRepo([string]$Repo) {
    if ($Repo) { return $Repo }
    $r = Invoke-GhCli @('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner')
    if ($r.ExitCode -ne 0 -or -not $r.Output.Trim()) { throw "无法通过 gh repo view 解析当前仓库，请显式传入 -Repo owner/name：$($r.Output.Trim())" }
    return $r.Output.Trim()
}

function Get-MainProtectionPlan([string]$Repo, [string]$Branch = 'main', [string]$RequiredCheck = 'ci-windows-required', [string]$RulesetName = 'mylifeos-main-pr-required', [string]$Enforcement = 'active') {
    Assert-RepoAndBranch $Repo $Branch $RequiredCheck $RulesetName
    if ($Enforcement -notin @('active', 'evaluate', 'disabled')) { throw "Enforcement 非法：$Enforcement" }

    $allRulesets = @(Invoke-GhApiJson -Method GET -Path "repos/$Repo/rulesets?includes_parents=true&per_page=100" | Where-Object { $null -ne $_ })
    $repoRulesets = @($allRulesets | Where-Object { $_.source -eq $Repo })
    $classic = Invoke-GhApiJson -Method GET -Path "repos/$Repo/branches/$Branch/protection" -AllowNotFound

    $warnings = [System.Collections.Generic.List[string]]::new()
    if ($classic) {
        $warnings.Add('main 已存在经典分支保护（Classic Branch Protection）。本脚本绝不修改或删除它；规则集会与其叠加生效。')
        if ($null -ne $classic.PSObject.Properties['required_pull_request_reviews'] -and $classic.required_pull_request_reviews) {
            $cnt = [int]$classic.required_pull_request_reviews.required_approving_review_count
            if ($cnt -gt 0) { $warnings.Add("经典保护要求 $cnt 个审批；单人仓库作者无法自审批，需管理员在 Settings 中单独调整（脚本不会代改）。") }
        }
    }

    $otherSummaries = [System.Collections.Generic.List[object]]::new()
    foreach ($rs in $allRulesets) {
        $detail = $null
        try { $detail = Invoke-GhApiJson -Method GET -Path "repos/$Repo/rulesets/$($rs.id)" } catch { $warnings.Add("读取规则集 $($rs.name)（id=$($rs.id)）详情失败：$($_.Exception.Message)") }
        $otherSummaries.Add([ordered]@{ id = $rs.id; name = $rs.name; enforcement = $rs.enforcement; source_type = $rs.source_type })
        if ($detail -and $rs.name -ne $RulesetName -and (-not $detail.conditions -or @($detail.conditions.ref_name.include) -contains "refs/heads/$Branch")) {
            foreach ($rule in @($detail.rules)) {
                if ($rule.type -eq 'pull_request' -and $rule.parameters.required_approving_review_count -gt 0) {
                    $warnings.Add("既有规则集 $($rs.name) 要求 $($rule.parameters.required_approving_review_count) 个审批（叠加生效，本脚本不修改）。")
                }
            }
        }
    }

    $mine = @($repoRulesets | Where-Object { $_.name -eq $RulesetName })
    if ($mine.Count -gt 1) { throw "存在多个同名仓库规则集 $RulesetName，拒绝猜测覆盖；请先由管理员合并/重命名。" }
    $body = New-BranchRulesetBody $Branch $RequiredCheck $RulesetName $Enforcement
    $action = 'create'
    $method = 'POST'
    $endpoint = "repos/$Repo/rulesets"

    if ($mine.Count -eq 1) {
        $id = $mine[0].id
        if (-not ($id -is [int] -or $id -is [long] -or "$id" -match '^[0-9]+$')) { throw "规则集 id 非法：$id" }
        $detail = Invoke-GhApiJson -Method GET -Path "repos/$Repo/rulesets/$id"
        if (-not $detail -or $detail.source -ne $Repo) {
            throw "同名规则集 id=$id 不是目标仓库级规则集（source=$($detail.source)），拒绝写入。"
        }
        $same = (Get-NormalizedRulesetSignature $detail) -ceq (Get-NormalizedRulesetSignature $body)
        if ($same) {
            $action = 'none'
            $method = ''
            $endpoint = ''
        } else {
            $action = 'update'
            $method = 'PUT'
            $endpoint = "repos/$Repo/rulesets/$id"
        }
    }

    return [ordered]@{
        repo = $Repo
        branch = $Branch
        required_check = $RequiredCheck
        ruleset_name = $RulesetName
        apply_requested = $false
        action = $action
        method = $method
        endpoint = $endpoint
        body = $body
        warnings = $warnings.ToArray()
        existing_rulesets = $otherSummaries.ToArray()
        classic_protection_present = [bool]$classic
    }
}

function Invoke-MainProtection {
    param(
        [string]$Repo = '',
        [string]$Branch = 'main',
        [string]$RequiredCheck = 'ci-windows-required',
        [string]$RulesetName = 'mylifeos-main-pr-required',
        [string]$Enforcement = 'active',
        [switch]$Apply
    )
    $resolvedRepo = Resolve-TargetRepo $Repo
    $plan = Get-MainProtectionPlan -Repo $resolvedRepo -Branch $Branch -RequiredCheck $RequiredCheck -RulesetName $RulesetName -Enforcement $Enforcement
    $plan['apply_requested'] = [bool]$Apply

    Write-Host "目标仓库：$resolvedRepo；分支：$Branch；required check：$RequiredCheck（integration_id=$GitHubActionsIntegrationId）"
    Write-Host "已有规则集数：$(@($plan.existing_rulesets).Count)；经典分支保护：$($plan.classic_protection_present)"
    foreach ($w in @($plan.warnings)) { Write-Warning $w }
    Write-Host "计划动作：$($plan.action)（$($plan.method) $($plan.endpoint)）"
    $bodyJson = $plan.body | ConvertTo-Json -Depth 20
    Write-Host $bodyJson

    if (-not $Apply -or $plan.action -eq 'none') {
        if (-not $Apply) { Write-Host '预览模式（未传 -Apply）：未修改任何远端设置。' } else { Write-Host '规则已符合目标，跳过写入。' }
        return $plan
    }

    # 写入边界硬约束：只允许仓库级 rulesets 集合/单条端点的 POST 或 PUT，绝不触碰经典保护、DELETE 或其他规则集。
    $escapedRepo = [regex]::Escape($resolvedRepo)
    $allowedEndpoint = if ($plan.action -eq 'create') {
        $plan.method -eq 'POST' -and $plan.endpoint -ceq "repos/$resolvedRepo/rulesets"
    } else {
        $plan.method -eq 'PUT' -and $plan.endpoint -match "^repos/$escapedRepo/rulesets/[0-9]+$"
    }
    if (-not $allowedEndpoint) { throw "拒绝非白名单写入端点：$($plan.method) $($plan.endpoint)" }

    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('mylifeos-ruleset-' + [guid]::NewGuid().ToString('N') + '.json')
    try {
        [IO.File]::WriteAllText($tmp, ($bodyJson + "`n"), [Text.UTF8Encoding]::new($false))
        $created = Invoke-GhApiJson -Method $plan.method -Path $plan.endpoint -InputFile $tmp
        if (-not $created -or -not $created.id) { throw '写入规则集响应缺少 id。' }
        $verify = Invoke-GhApiJson -Method GET -Path "repos/$resolvedRepo/rulesets/$($created.id)"
        if (-not $verify -or $verify.name -ne $RulesetName -or $verify.enforcement -ne $Enforcement) {
            throw "规则集写入后回读校验失败（id=$($created.id)）。"
        }
        Write-Host "规则集已生效并回读校验通过：id=$($created.id) name=$($verify.name) enforcement=$($verify.enforcement)"
    } finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
    return $plan
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        Invoke-MainProtection -Repo $Repo -Branch $Branch -RequiredCheck $RequiredCheck -RulesetName $RulesetName -Enforcement $Enforcement -Apply:$Apply | Out-Null
        exit 0
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
}
