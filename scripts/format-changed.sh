#!/usr/bin/env bash
# PostToolUse hook: format the file Claude just edited. Never blocks the edit.

file=$(jq -r '.tool_input.file_path // empty' 2>/dev/null)
[ -n "$file" ] && [ -f "$file" ] || exit 0
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"

case "$file" in
  *.java)
    [ -x "$root/backend/gradlew" ] || exit 0
    # spotlessIdeHook limits Spotless to this one (absolute) path.
    (cd "$root/backend" && ./gradlew -q spotlessApply "-PspotlessIdeHook=$file") >/dev/null 2>&1
    ;;
  *.ts | *.tsx)
    [ -d "$root/mobile/node_modules" ] || exit 0
    (cd "$root/mobile" && npx prettier --write "$file") >/dev/null 2>&1
    ;;
esac
exit 0
