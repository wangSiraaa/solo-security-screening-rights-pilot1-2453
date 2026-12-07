#!/usr/bin/env bash
# 用一棵 Git 参考工作树（停在任务初始材料提交）运行项目附的小测，
# 确认两种变化（整单解除 cut.mjs / 部分时窗解除 window.mjs）都能从旧案追到。
#
# 用法：bash scripts/verify-reference-worktree.sh [worktree-path]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REF_COMMIT="9f4dbabad2f8c65c21d25f7de6e5d430dd7fc21d"
WT="${1:-/tmp/solo-reference-worktree-2456}"

cd "$ROOT"

# 清理指向已不存在目录的旧注册，保证脚本在同一容器内可重复运行。
git worktree prune

if [ ! -e "$WT/.git" ]; then
  echo ">> 创建参考工作树：$WT @ $REF_COMMIT（初始任务材料，不含本次维修子系统改动）"
  git worktree add --detach "$WT" "$REF_COMMIT"
else
  echo ">> 参考工作树已存在：$WT"
fi

echo ">> git worktree list"
git worktree list

echo ">> 在参考工作树运行项目附的两个小测"
( cd "$WT" && node baseline_checks/cut.mjs && node baseline_checks/window.mjs )

echo ">> 参考工作树小测全部通过：两种变化均可从原工单旧轮次追到。"
