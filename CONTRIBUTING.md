# Contributing

## Git flow

- `develop` is the default branch, and all work merges into it. `main` holds released versions only.
- Each issue gets one branch from an up-to-date `develop`, named `feature/<issue>-<slug>`, or
  `chore/<issue>-<slug>` for tooling and docs.
- Commit subjects use a type prefix: `feat:`, `fix:`, `test:`, `docs:`, `refactor:` or `chore:`.
- Never commit to `develop` or `main` directly.

In Claude Code, `/start-task <issue>` sets up the branch and plan, and `/open-pr` opens the pull request.

## Pull requests

- One issue per PR, into `develop`, with `Closes #<issue>` in the body.
- Aim for under about 600 changed lines, not counting lockfiles and generated files. Split larger work.
- Write tests first, and map each acceptance criterion to a test.
- Fill in every section of the template, including AI assistance.
- Read the whole diff yourself before merging. Squash-merge when the checks pass.
- A change to the stack, data model, sync, auth or API contract needs an ADR in `docs/adr/`.
- Add an entry to `docs/journal.md` after opening the PR.

## Claude Code hooks

- `scripts/format-changed.sh` formats each file after an edit and never blocks.
- `scripts/verify-changed.sh` runs when Claude stops. It runs unit tests and type checks for the apps changed
  on the branch, and sends Claude back if they fail. Integration tests do not run here.

## Releases

Versions are `X.Y.Z`. Breaking API changes also need a new `/v2` path (ADR-005).

1. Check that `develop` is green and the milestone `vX.Y.Z` has no open issues.
2. Set the version in the backend and mobile builds through a PR into `develop` from `chore/release-X.Y.Z`.
   It needs no issue.
3. Open the release PR, with release notes listing the merged PRs since the last tag:
   `gh pr create --base main --head develop --title "release: vX.Y.Z"`
4. Merge it with a **merge commit**. A squash would make `main` and `develop` diverge.
5. Tag the merge commit and push the tag:
   `git checkout main && git pull && git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`
6. `gh release create vX.Y.Z --verify-tag --title "vX.Y.Z" --notes-file <notes>`
7. Deploy the tagged version, then check the health endpoint and a sync from a phone.
