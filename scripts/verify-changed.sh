#!/usr/bin/env bash
# Stop hook: check the apps changed on this branch. Silent unless a check fails.
# "Changed" means uncommitted, untracked, or committed since origin/develop.

base=origin/develop
active=$(jq -r '.stop_hook_active // false' 2>/dev/null)
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
cd "$root" 2>/dev/null || exit 0

has_base=false
git rev-parse --verify -q "$base" >/dev/null && has_base=true

changed=$(
  git diff --name-only HEAD 2>/dev/null
  git ls-files --others --exclude-standard
  if $has_base; then git diff --name-only "$base...HEAD" 2>/dev/null; fi
)

failed=false
# check <label> <dir> <command...>: run quietly, show output only on failure.
check() {
  local label=$1 dir=$2 output
  shift 2
  if ! output=$(cd "$dir" && "$@" 2>&1 </dev/null); then
    failed=true
    printf '%s failed:\n%s\n\n' "$label" "$output" >&2
  fi
}

if grep -q '^backend/' <<<"$changed" && [ -x backend/gradlew ]; then
  # The Gradle "test" task must exclude the JUnit tag "integration".
  check "Backend unit tests" backend ./gradlew -q test
fi

if grep -q '^mobile/' <<<"$changed" && [ -d mobile/node_modules ]; then
  check "Mobile type check" mobile npx tsc --noEmit
  if $has_base; then
    check "Mobile tests" mobile npx jest "--changedSince=$base" --silent
  else
    check "Mobile tests" mobile npx jest --onlyChanged --silent
  fi
fi

$failed || exit 0
# Exit 2 sends Claude back to fix it. If it already was, report without blocking.
[ "$active" = true ] && exit 1
exit 2
