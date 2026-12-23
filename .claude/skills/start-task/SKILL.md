---
name: start-task
description: Start work on a GitHub issue - create its branch and plan it against the acceptance criteria.
disable-model-invocation: true
argument-hint: <issue-number>
---

Start issue #$ARGUMENTS. If no number was given, ask for it and stop.

1. If `git status --short` is not empty, stop and tell me.
2. `gh issue view $ARGUMENTS`. If a "blocked by" issue is still open, tell me before going on.
3. `git checkout develop && git pull`
4. `git checkout -b feature/$ARGUMENTS-<slug>`, with a slug of 2-4 words from the issue title. Use `chore/`
   instead of `feature/` if the issue is only tooling or docs.
5. `gh issue edit $ARGUMENTS --add-assignee @me`
6. List the acceptance criteria with their IDs, and the SPEC.md sections and ADRs that apply. Read those
   sections only, not the whole spec.
7. Give me a plan with:
   - files to create or change
   - the tests, each mapped to an AC ID, and any AC with no test called out
   - a size estimate in changed lines, with a proposed split if it is over ~600
   - anything beyond the acceptance criteria, flagged as an addition
   - conflicts between the issue, the spec and the ADRs

Then wait for my approval. Do not write code before it.
