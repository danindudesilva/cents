---
name: open-pr
description: Check the current feature branch, push it and open a pull request into develop.
disable-model-invocation: true
---

1. Stop if the branch is not `feature/<n>-<slug>` or there are uncommitted changes. `<n>` is the issue number.
2. `git fetch origin develop`, then run the full checks for each changed app, using the commands in
   `backend/CLAUDE.md` and `mobile/CLAUDE.md`, integration tests included. Stop if anything fails.
3. Report the size, without lockfiles and generated files:

   ```
   git diff --shortstat origin/develop...HEAD -- . ':(exclude,glob)**/package-lock.json' \
     ':(exclude,glob)**/gradle.lockfile' ':(exclude)backend/gradlew*' ':(exclude)backend/gradle/wrapper'
   ```

   Also exclude any other path marked `linguist-generated` in `.gitattributes`. Over ~600 changed lines,
   warn me, suggest a split and wait for my answer.
4. Write the PR body from `.github/pull_request_template.md` to a temporary file outside the repo:
   - `Closes #<n>`
   - every acceptance criterion in the issue, with the test that covers it or "not covered" and why
   - only checks that were really run
   - under AI assistance, what Claude generated. Ask me what I changed; do not guess.
5. `git push -u origin HEAD`. If it is denied, stop and tell me. Do not push another way.
6. `gh pr create --base develop --title "<type>: <summary>" --body-file <file>`
7. Give me the PR link and remind me to add an entry to `docs/journal.md`.
