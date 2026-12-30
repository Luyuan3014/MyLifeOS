# MyLifeOS 分支开发规范

本规范适用于整个仓库，包括协调者、Orca worker 和其他开发代理。代码、测试、文档与配置变更一律走工作分支和 Pull Request（PR）。

## 开始工作

1. 修改文件或派发任务前，运行 `git status --short --branch` 和 `git fetch origin main`，确认当前分支、工作区改动和远端基线。保留已有改动，不擅自清理、覆盖或混入本次提交。
2. **禁止在 `main` 上直接开发、提交或推送。** 本地 `main` 仅用于同步和核对已合并的代码。禁止强推 `main`、绕过必需检查或临时关闭分支保护。
3. 新任务从最新的 `origin/main` 创建独立分支，例如 `git switch --no-track -c feat/job-matching origin/main`。按用途使用 `feat/`、`fix/`、`refactor/`、`docs/` 或 `ci/` 前缀，后接简短的任务名。继续同一任务时复用对应分支。
4. 协调者派发任务时写明工作分支和允许修改的范围。worker 开工前核对分支，发现处于 `main`、分离头指针状态或错误分支时停止写入并报告协调者。并行任务使用不同分支时各用独立工作树，禁止在共用工作树中擅自切换分支。

## 提交与合并

1. 每批提交只处理一个可独立理解的功能或修复，包含必要的测试、文档与配置。提交前检查 `git status`、`git diff`，按路径或用 `git add -p` 暂存，再检查 `git diff --cached` 和 `git diff --cached --check`。
2. 提交标题采用 `type(scope): 一句话概括该批次功能`。正文用 2 至 4 条 `-` 列表说明符号或配置变化、约束和失败行为，不列文件名。强耦合改动必须合并提交时，在正文说明原因。
3. 按风险完成本地验证，推送工作分支，向 `main` 提交 PR，写明变更范围、验证结果和未解决风险。协调者负责核对 worker 的交付和最终差异。
4. **只有分支已跟上最新 `main` 且 GitHub 必需检查 `ci-windows-required` 通过，才可合并 PR。** 检查失败时在原分支修复并重新验证。优先用合并提交保留分批历史，合并后在干净工作区执行 `git switch main` 和 `git pull --ff-only origin main`。无法快进时先核对分歧，不强制重置。

## 版本发布

仅在用户要求发布时执行 [README 的版本与发布流程](README.md#版本与发布)。在工作分支同步版本、完成验收并单独提交版本变更。PR 合并后，在已合入 `origin/main` 的对应提交上创建带说明的 `vX.Y.Z` 注释标签。运行 `scripts/release-guard.ps1` 通过后只推送该标签，由 GitHub Actions 发布。确认 Release 已公开并核对便携包与校验文件，不覆盖已发布的版本或标签。
