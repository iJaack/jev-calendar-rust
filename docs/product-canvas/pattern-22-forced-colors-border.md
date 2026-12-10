# Product Canvas: Pattern 22 forced-colors border

**Scope:** Public booking web page, Designer follow-up (1) from December 6, 2026. No repository or scoped `AGENTS.md`. Ready for local implementation from the Designer feedback. No new flow, component, or interaction.

| Story | Observable acceptance | Verification |
| --- | --- | --- |
| P22-FC-01: As a visitor using forced colors, I can see each date plate as one object and read my confirmation. | In Chiaro and Ombra, the public booking canvas and plate use paired `Canvas`/`CanvasText` with the user's color scheme. The existing 1px outer edge and hatches use `CanvasText`; the edge, hatches, date glyphs, and confirmation copy visibly contrast against their painted backgrounds. Normal colors and the existing `--jk-line: var(--jk-hair)` alias are unchanged. | Observe red then green in `book-orari`; check HTML asset digests with `forma-v2` and regressions with `frontend`. Coordinator repins and runs the existing isolated Chrome matrix with rendered pixel checks, including Ombra confirmation and later date states. Computed color equality alone is insufficient. |

**Interface and reuse:** Reuse `.date-plate` and `.date-plate-confirm`, including the existing 64px confirmation number, panel radius, and responsive layout. The plate is display-only. The month grid and booking controls behave as before, and loading, empty, retry, and error states are unchanged.

**Non-goals:** No typography, motion, preselection, working-hours, API, or other behavior changes. No production rollout or changes to manage/privacy appearance. No open design decisions.
