#!/bin/bash
set -u
artifact_dir="$(cd "$(dirname "$0")" && pwd)"
stock_stage="/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/.runtime-cache/sdk-stage-PmyYDA"
run_dir="$artifact_dir/reviewed-run"
run_case() {
  local label="$1"
  local script="$2"
  shift 2
  printf 'START %s\n' "$label"
  node --experimental-transform-types "$artifact_dir/reviewed/$script" "$stock_stage" "$run_dir" "$@" > "$run_dir/$label.log" 2>&1
  local status=$?
  printf '%s\t%s\n' "$label" "$status" | tee -a "$run_dir/exit-codes.tsv"
}
run_case gate-1-queued-control a8-gate-1-dual-tab-lock.ts --mode=corrected-control
run_case gate-1-failfast a8-gate-1-dual-tab-lock.ts --mode=injected-reseed
run_case gate-2-lease a8-gate-2-cancel-ghost.ts --mode=injected-reseed
run_case gate-2-stock a8-gate-2-cancel-ghost.ts --mode=pure
run_case gate-3-stock a8-gate-3-late-second-commit.ts --mode=pure
run_case gate-3-second-write a8-gate-3-late-second-commit.ts --mode=injected-reseed
