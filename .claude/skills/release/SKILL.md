---
name: release
description: Release a version by merging develop into main and tagging it.
disable-model-invocation: true
argument-hint: <version, e.g. 1.0.0>
---

Release version $ARGUMENTS by following "Releases" in `CONTRIBUTING.md`. That section is the source of truth.

Before starting, stop and tell me if:
- the version is missing, is not `X.Y.Z`, or the tag `v$ARGUMENTS` already exists
- the working tree is not clean, or local develop differs from origin/develop
- `main` is not on origin
- checks on develop are failing, or the milestone `v$ARGUMENTS` still has open issues

While releasing:
- Open the version bump PR yourself, not through `/open-pr`. First run the full checks in `backend/CLAUDE.md`
  and `mobile/CLAUDE.md`, and stop if any fail. I merge it. Wait until `gh pr view` reports it as merged.
- Show me the release notes before opening the release PR.
- I merge the release PR. Wait until `gh pr view` reports it as merged.
- Ask me before pushing the tag. If a push is denied, stop and do not push another way.
