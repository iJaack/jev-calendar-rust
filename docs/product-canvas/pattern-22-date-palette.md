# Product Canvas — Pattern 22 «La data a palette» (book.jaack.me)

Spec: `context/SPEC.md` (v1.1, approved by Giacomo 5 Dec 2026). Repo: iJaack/jev-calendar-rust, branch `feat/pattern-22-date-palette` from main @81fa951. Frontend only on the public booking page.

## User stories

1. As a visitor opening the times panel, I already see a selected day: the first day with a Consigliato slot (`recommendedDate`), or the first day with any availability if none is recommended, so I do not start from an empty prompt.
2. As a visitor, I read the chosen date as a three-palette plate (weekday | number | month), so the date has the typographic weight of the booking’s main fact.
3. As a visitor changing day, I see motion only on the palette whose value changes (140ms, translateY 4px + opacity, ease-out). Same-month changes leave the month palette still. If I prefer reduced motion, the text updates instantly.
4. As a visitor, I choose a day only from the month grid. The plate is a display, not a control.
5. As a visitor, days without times look unavailable in the grid itself (ink t3, no hover, aria-disabled / non-interactive) so I do not have to open them to find out.
6. As a visitor who has just booked, I see “Sei in agenda” / “You’re scheduled” with the same plate larger (number 64px) and the time plus timezone underneath.
7. As a visitor in Italian or English, palette abbreviations follow `lang` (it: gio/dic, en: Thu/Dec) and the plate’s accessible name is the full date.

## Observable acceptance criteria

- Opening a month that has a `recommendedDate` in `dates` selects that date and shows its plate; opening a month with dates but no recommended date selects `dates[0]`; opening a month with no dates leaves the plate as “Scegli una data” / “Choose a date” and does not invent a day. An explicit `preferredDate` that is still available still wins (duration / timezone / retry).
- The `.times-date` row is gone as the typographic treatment. In its place: one plate, three palettes, 1px `var(--jk-line)` hatches, no accent on the plate. Number 44px / 36px below 520px, tabular nums, weight 650. Weekday and month 15px small-caps +0.06em. Radius as existing panels.
- Only changed palettes animate (140ms, translateY 4px + opacity, ease-out). `prefers-reduced-motion: reduce` and `html.jk-rm`: instant. No extra aria-live for the animation. Existing `#slots` and `#timezone-live` aria-live remain.
- Palettes are not buttons or links. Clicks that change the day still come from the calendar grid.
- Unavailable in-range days: t3, no hover, non-interactive, announced as unavailable (`aria-disabled` and/or native `disabled` plus the existing “no available times” name). Current main already uses `disabled` + t3 + no hover; verify and document.
- Confirm plate number is 64px; time and timezone sit under the plate.
- `lang=it` short labels are Italian (gio/dic); `lang=en` are English (Thu/Dec). `aria-label` is the complete date (e.g. «giovedì 10 dicembre 2026»); palettes `aria-hidden`.
- `forced-colors: active`: hatches are `CanvasText`.
- Asset `?v=` digests still match file hashes. No inline script or style (CSP).

## UI states and navigation

- Month loading: existing loading copy and skeleton; no false date on the plate.
- Month with availability: preselected day, plate filled, slots list (existing aria-live).
- Month with no availability: plate “Scegli una data” / “Choose a date”; longer empty-month message stays in `#availability-status` with retry.
- Availability error: existing unavailable status; plate does not show a fake date.
- Day change, same month / other month: plate updates; only changed palettes move.
- Details step: existing form; plate not required here unless already shown in the summary — do not invent a second chooser.
- Success: “Sei in agenda” + large plate + time + timezone + existing links.
- Themes: Chiaro (`data-theme="light"`) and Ombra (`data-theme="dark"`).
- Widths: Duo closed 466px (stacked grid and times, number 36px below 520px); Duo open ~669px and desktop 1280px (plate replaces the date row, grid unchanged).

## Controls

- Month grid buttons: the only date selector. Previous/next month unchanged.
- Duration, timezone, retry, back: unchanged; they may pass `preferredDate` into `loadMonth`.
- The date plate: display only. Not a control.
- Slot list, Next, booking form, success links: unchanged except the confirm date typography.

## Layout measures

- Plate number: 44px default, 36px when width < 520px, 64px on the confirm plate.
- Weekday/month: 15px, small-caps, letter-spacing 0.06em, weight inherited unless the spec requires otherwise (number is 650).
- Hatches: 1px `var(--jk-line)`; under `forced-colors`, `CanvasText`.
- Motion: 140ms, translateY 4px, opacity, ease-out; none under reduced motion.
- Reuse existing panel radius and ink tokens. No new accent on the plate.

## Design-system reuse

- Tokens: `--jk-line`, `--jk-ink`, `--jk-t3`, existing panel radius, typography from the Jaack system already on the page (`app.css`, `jaack-local.css`, `book-orari.css`).
- Theme switch and `html.jk-rm` already exist. Ombra = dark theme.
- Do not add a new palette accent; Consigliato colour stays on the grid (`.recommended`) and key.

## Verification per story

- Node tests (testlab exec): `tests/frontend.mjs` (preselection, cache, month load), `tests/book-orari.mjs` (copy, digests, lang day labels / plate), `tests/forma-v2.mjs` (digests and design-system loading). Add focused tests for palettes, motion flags, aria, short lang labels, confirm plate, empty-month plate copy.
- Browser visual captures: testlab browser lane is blocked; write `CAPTURES.md` with the Designer matrix (preselect, same-month change, other-month change, confirm, Chiaro + Ombra, 466 / 669 / 1280, reduced-motion) and sample data only.
- Adversarial self-review recorded in SESSION-RESULT.md.

## Failure and recovery

- Empty month, partial month, network/unavailable, expired preview, slot or date gone: keep existing status strings and retry/refresh behaviour; only the plate’s empty typography changes as specified.
- If `recommendedDate` is missing or not in `dates`, fall back to `dates[0]`; never select an unavailable day.

## Out of scope

- `hours.start = 10` (approved earlier, not in main, not this session).
- Availability ranking, workload, travel timezones, booking types, owner dashboard, manage page.
- Push, PR, merge, deploy, LaunchAgents, `scripts/release.py`, `~/Developer`, live `dist/`, real `.env`, real bookings, the Cloudflare port session on the Mac mini.
