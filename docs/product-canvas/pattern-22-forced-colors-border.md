# Product Canvas: Pattern 22 forced-colors border

**Scope:** Public booking web page, Designer follow-up (1) from December 6, 2026. No repository or scoped `AGENTS.md`. Ready for local implementation from the Designer feedback. No new flow, component, or interaction.

| Story | Observable acceptance | Verification |
| --- | --- | --- |
| P22-FC-01: As a visitor using forced colors, I can see each date plate as one object. | The existing 1px outer edge and inter-palette hatches both use `CanvasText` when forced colors are active, in the times panel and the larger «Sei in agenda» / «You’re scheduled» confirmation. In normal colors, the existing `--jk-line: var(--jk-hair)` alias and appearance are unchanged. | Extend the `book-orari` CSS contract and observe red before the fix. Verify the shared `.date-plate` class covers both states. Run `book-orari`, `forma-v2` (asset digests), and `frontend` (no new failures) through testlab. Browser visual verification requires the blocked browser lane. |

**Interface and reuse:** Reuse `.date-plate` and `.date-plate-confirm`, including the existing 64px confirmation number, panel radius, and responsive layout. The plate is display-only. The month grid and booking controls behave as before, and loading, empty, retry, and error states are unchanged.

**Non-goals:** No typography, motion, preselection, working-hours, API, or other behavior changes. No captures or release in this session. No open design decisions.
