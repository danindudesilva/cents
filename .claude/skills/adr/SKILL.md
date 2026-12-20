---
name: adr
description: Record an architecture decision in docs/adr. Use when a choice affects the stack, data model, sync, auth or API contract, or changes an existing ADR.
---

1. Check `docs/adr/` for an ADR that already covers this. If one does, ask whether to amend or supersede it.
2. Write `docs/adr/NNN-kebab-title.md`, where NNN is the next number with three digits. Use this shape:

   ```
   # ADR-NNN: Title

   Status: Proposed · YYYY-MM-DD

   ## Context
   ## Decision
   ## Consequences
   ## Alternatives rejected
   ```

   - Context: the forces, citing SPEC sections and AC IDs.
   - Decision: what we do, specific enough to review code against.
   - Consequences: costs and risks too, not just benefits.
   - Alternatives rejected: one line each, with the reason.
3. Keep it under about 40 lines. If it conflicts with the spec, say so in the ADR and tell me.
4. Set the status to Accepted only when I say so. When superseding, update the old ADR's status line.
