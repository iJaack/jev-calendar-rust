# Product Canvas: guest basics, personal links, meeting brief (book.jaack.me)

Owner: Jaack. Flow and mockup approved 24 Dec 2026 ("ok go"), including a strict public page (one meeting a day, three a week) with personal links allowed past it. Three stacked PRs. No deployment is authorized by this canvas.

Baseline (27481f1): Rust 72, providers 65, http-compat 6, gateway 2, frontend 22, book-orari 18, booking-types 1, release 51 tests pass; 5,900 comparisons pass. `tests/forma-v2.mjs` exits 0 but already reports one failed assertion ("canonical default gold").

## PR 1: guest basics

| ID | Outcome | Acceptance | Verification |
| --- | --- | --- | --- |
| A1 | Nobody can book a holiday | Italian public holidays (1 Jan, 6 Jan, Easter Monday, 25 Apr, 1 May, 2 Jun, 15 Aug, 4 Oct from 2026, 1 Nov, 8 Dec, 25 Dec, 26 Dec) and owner `closedDates` offer no slots in month, day, booking and reschedule. The date tested is the host's civil date in that day's host zone. | Rust unit; provider integration for preview, book and reschedule |
| A2 | Closed days do not eat the weekly cap | `week_plan` gives closed days zero slots and hands the cap to open days | Rust unit |
| A3 | Owner controls closures | Settings `observeHolidays` (default true) and `closedDates` (sorted unique valid dates, max 366). Omitted fields keep their current value. Editable on the dashboard. | Provider or http test, dashboard DOM check |
| A4 | Rollback | `JEV_HOLIDAYS=off/0/false` restores the previous behavior without migration | Integration |
| B1 | Open tabs do not lock guests out | Availability limit is 120 per 15 min per client; booking (5/h) and management (60) unchanged | Gateway |
| C1 | HEAD works | HEAD on `/`, `/manage`, `/privacy`, `/health`, `/api/config`, assets matches GET status and headers with an empty body | Gateway against the real private service |
| D1 | Shared links have a preview | Description, Open Graph and Twitter tags; 1200x630 image served from `/assets/` | DOM test, image check |
| E1 | Italian guests read Italian | `/manage` follows the same language detection as `/`. Guest-facing server errors carry a stable `code`; `error` text is unchanged. Unknown codes show a translated generic message. | DOM tests in both languages |

## PR 2: personal links

| ID | Outcome | Acceptance | Verification |
| --- | --- | --- | --- |
| F1 | Owner creates, lists and revokes links | Dashboard form: who, topic, length 30/45/60, booking type, skip load limits. Expires after 14 days. Owner session and same-origin intent required; never reachable through the public gateway. The list holds the newest 100 plus every older unrevoked, unexpired link without a confirmed booking | Integration, gateway denial, DOM |
| F2 | Guest sees a page made for them | `/#i=<token>` shows name, topic, fixed length; name prefilled and editable; no duration or type choice | DOM, browser |
| F3 | The server decides | Length, type and cap skipping come from the stored invite, never from the request. Skipping caps means load mode `normal`: conflicts, buffers, notice, hours, holidays, travel days and workload bands still apply. | Integration |
| F4 | One booking per link | Claimed inside the reservation transaction. Same idempotency key replays safely. A cancelled or failed booking frees the link until it expires. Two concurrent bookings: exactly one wins. | Integration |
| F5 | Rescheduling keeps the permission | An existing invited booking keeps cap skipping for slots and change, even after expiry or revocation | Integration |
| F6 | Bad links are clear | Invalid, expired, revoked, used and unavailable links show a translated message and a link to the public page; never a silent fallback. A link whose booking type was removed is unavailable at view, preview and booking, never uses another calendar, and stays revocable. Retries of pending or confirmed bookings keep their stored type, account and calendar. An unconfirmed booking is told apart from a used link for guest and owner: the guest is asked to contact Jaack, with no promise of an invitation and no public-page link | DOM, integration |
| F7 | Compatible storage | Additive table and nullable column only. The previous binary still opens the database. | Store test |
| F8 | Public limits are strict | Pending and confirmed bookings are deducted from the daily cap of their host civil day as well as the weekly cap, in every capped mode, including after working hours change. Cancellation frees the day. An unfinished move holds both days. Reschedule preview, change and same-key retry discount only the server-identified booking. That booking keeps one place on each host day it holds, however the week ranks after it was made, so it can move within its own day in a full week. A saved move or pending creation retries at its exact time even when other times now rank above it. The place is for that booking alone: new guests and moves to other days stay strict, and conflicts, buffers, hours, length, notice, holidays, closed dates, travel and workload bands are checked again. Booked days no longer receive a weekly place, so it moves to another open day. | Rust unit (`workload`); `tests/personal-links.mjs`: changed hours, full week, pending retry, interrupted move across restart and weeks, reflected free/busy, cancellation, reschedule, link permission |

Token: opaque random id plus HMAC with its own domain string, in the URL fragment so it never reaches request logs. Tokens are not logged or stored; the owner list re-derives them.

## PR 3: meeting brief

| ID | Outcome | Acceptance | Verification |
| --- | --- | --- | --- |
| G1 | Guest says what to decide | Required "What should we decide?" (max 240 characters) on personal and public pages. Server requires it for invites and accepts its absence on public requests for older clients. | DOM, integration |
| G2 | Owner sees it | Dashboard lists upcoming meetings with time, guest, topic and answer | Integration, DOM |
| G3 | Morning routine can read it | Jaack OS bookings API returns `brief` only with `include=brief`; the default response is byte-compatible | Integration |

The answer is never copied into the Google event: guests supply the attendee address, so free text there could be used to send unwanted mail. Past notes and open tasks are added by the morning routine, outside this repository.

## Interface

Reuse existing tokens and components: `duration-option`, `details-form`, `selected-summary`, `date-plate`, `confirm-button`, owner dashboard panels. No new palette or shared component. CSP forbids inline script and style. Asset `?v=` digests must match. Check 390 and 1280 px, light and dark, English and Italian, keyboard focus.

## Release and recovery

Rust services only; no App Store target exists. Deployment uses `scripts/release.py switch` after separate authorization, with a database backup. Rollback restores the previous release against the same database. At activation the owner sets load mode to ultra heavy in the dashboard.
