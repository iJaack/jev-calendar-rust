# JEV Calendar Rust backend

A native Rust replacement for the current book.jaack.me private API and public gateway. One compiled binary runs in two modes. The booking frontend, SQLite schema, OAuth URLs, encrypted credentials, capability links, host/viewer timezone rules, workload policy and JAACK OS integration remain compatible.

Status on 9 October 2026: release `20261009T080002Z-ff54b090f32b` restores calendar previews after a readable subscribed calendar returned FreeBusy `notFound`. Its events now provide conflict coverage through the bounded fallback described below. An isolated real-calendar preflight succeeded before guarded activation. Independent readback confirmed ready Rust previews on both listeners and book.jaack.me, thirteen eligible October dates, and nine slots on the earliest eligible date, 14 October, after the normal workload refresh. Chrome verified the originally affected private page, changing dates, and the public page. All ten existing booking rows, eight initiative rules, booking settings and booking destination matched their pre-deployment values. All twelve documented checks passed, including seventeen provider tests. No live booking or invitation was created; the prior Rust release and a consistent pre-switch database backup are retained in the cutover directory.

Status on 6 October 2026: production is running Rust in both private API and public gateway modes after Jaack explicitly authorized the full switch. Release `20261006T131216Z-53d5fdd97541` serves the original ports, database and URLs with the v18 frontend identified by its content digest. Both listeners and public-domain health verified the Rust marker and ready calendar previews. Browser readback confirmed automatic selection of 7 October, the earliest eligible date, and subsequent day changes with live slots and no error. All eight existing booking rows match the consistent pre-deployment backup. No live events or invitations were created by this work. Fresh booking conflicts remain covered by synthetic provider tests.

The exact previous LaunchAgent plists and consistent database backup are retained in `.local/cutover-20261005T213517Z-b4f5df9e9d55`. Node is retained for rollback and is not running either production service. The proposed 48-hour observation period has not elapsed. Activation and readback evidence are in `evidence/cutover*.json`, `evidence/cutover.log` and `evidence/live-functional-readback.json`.

Source maintenance on 6 October removed an unused direct dependency, expanded the advisory and persistence code, and fixed release baseline checks after production status documentation changes. Release tooling now records the previous backend, so failed upgrades and rollback can restore an earlier Rust release as well as Node. That maintenance pass did not restart the then-active initial release.

Earlier on 6 October, the public month calendar failed when Google Routes returned no usable duration. Route decoding now rejects missing/invalid durations with a controlled provider error. Month scanning withholds the affected day, reports partial availability and continues checking other dates, including other days with in-person events. Explicit zero/fractional durations remain valid. The regression failed against the prior binary and passed with the fix. This behavior intentionally differs from the Node oracle, which silently converted missing durations to zero travel. Public browser readback verified 16 selectable October dates and live slots at 15:35 and 16:05 Europe/Rome on 9 October. Both listeners and public-domain health returned Rust; all eight existing booking rows remained identical. The previous Rust release is retained in the latest cutover directory, alongside the original Node rollback material.

## Earliest dates and background advice

The latest first-load optimization is live in release `20261006T131216Z-53d5fdd97541`, from implementation commit `a33c366`. Reusing compiled matchers and clipping workload events before classification reduced isolated real-calendar repeat month reads from 136.8-138.9 ms to 32.3-33.3 ms (four samples per release); first reads were 168.9 and 50.9 ms. A separate synthetic workload comparison produced identical output and reduced the median of three twenty-calculation runs from 59.5 to 11.9 ms. These are observed samples, not population percentiles. Final live loopback month/day reads were 57.0 ms and 2.7-3.3 ms; public-domain reads were 136.9 ms and 96.2-213.8 ms. All eighteen eligible dates remained present and 7 October opened first.

Full initial navigation has not been shown to improve consistently. Three in-app-browser runs with asset caching disabled took 433.1-683.3 ms before the CPU change and 614.0-846.6 ms afterward; the later runs had longer HTML or asset downloads despite faster month calculation. The final content-versioned asset release took 737.3 ms on its first new-URL visit. Two return visits took 694.6 and 570.3 ms and transferred zero CSS/JavaScript bytes, verifying reuse rather than an end-to-end speed guarantee. Two final date changes took 12.0 and 10.8 ms from the captured click through two subsequent animation frames after slot DOM insertion. Page/API responses remain uncached and the two-minute slot freshness bound and fresh confirmation checks remain unchanged. Browser probes were removed and normal caching restored.

Final checks passed four Rust unit tests, 5,932 oracle comparisons, six HTTP compatibility tests, fifteen synthetic-provider tests, fourteen frontend regressions, the gateway suite, nine release rehearsals, formatting, JavaScript syntax and Clippy with warnings denied. Both private/public listener readiness and public-domain health passed after the guarded switch; the eight booking rows, saved advice timestamp, eight-hour notice and twenty-minute spacing remain unchanged. No booking or invitation was created. The previous Rust release and current-database rollback configuration are retained. Timing, exact live GET/HEAD asset-cache headers, booking integrity and browser evidence are in `evidence/first-load-readback.json` and `evidence/first-load-browser-*.json`; raw check logs use `evidence/first-load-*.log`.

The shared-snapshot release was verified in public Chrome after realistic idle periods. A date click about 84 seconds after initial slots appeared took 17.2 ms to slot DOM insertion and 26.6 ms to two subsequent animation frames; its background recheck completed in about 341 ms. After the original preview's full source-age bound expired, another click took 169.7 ms to DOM insertion and 181.4 ms through the two frames. A later expired day took 191.6 ms, while a recent preview took 12.1 ms during revalidation. The earlier cold-path samples were 1.935 and 6.246 seconds with the same DOM/animation-frame method. These are individual desktop Chrome measurements, not mobile or percentile claims.

Initial navigation still took 1.865 seconds to a paint opportunity for populated slots in this Chrome run, including a 1.278-second month request. The optimized isolated real-calendar preflight measured 226.1 ms for the month and 12.8 ms for a day. Live loopback timing varied from that preflight, and public day API samples were 140-327 ms, so the initial-load target is not met consistently. Production first sync took 2.578 seconds before the private listener became available. Browser source-age resets confirm continuing independent refreshes; no new Jev advice was requested by these visits. Earlier Chrome timing evidence is retained in `evidence/shared-v17-readback.json` and `evidence/shared-browser.json`; the isolated preflight is in `evidence/shared-final-preflight.json`.

Before the latest optimization, frontend v18 shipped in release `20261006T115852Z-d242ac812051`. The selected day automatically rechecks while the calendar is visible and when returning to a visible tab. Entering booking details stops preview timers and ignores an earlier in-flight response; confirmation still checks fresh Google conflicts. Thirteen frontend regressions cover these behaviors. Chrome disconnected during the final verification, so the final release was checked in Codex's in-app browser. Hard-expired day changes took 128.8 and 268.3 ms through the two-frame measurement; recently refreshed days took 13.6 and 13.0 ms. A selected-day check occurred automatically after about 52 seconds idle and took 122.6 ms. No availability reads occurred while the untouched details form remained open, and going back checked the date again. Final public month API read was 280.9 ms and public day reads were 97.7-342.3 ms; the earlier initial-page limitation remains explicit rather than inferred from these API timings. All eight bookings, saved advice, notice and spacing remained unchanged. Final evidence: `evidence/shared-readback.json` and `evidence/shared-final-browser.json`.

The first attempted shared-snapshot activation was restored to the previous working Rust release when browser readback found unavailable previews. Google rejected the broad free/busy request with `timeRangeTooLong`; thirty-day windowing was verified against real Google reads on a separate database copy, added to the fake provider, and then redeployed. Readiness now checks the snapshot as well as process health. Both attempted release backups and the previous working launch configuration are retained; no old database was restored.

Earlier frontend v16 measurements: On 6 October, four public-browser day changes took 1.328-2.131 seconds before reuse and 7.4-10.7 milliseconds after deployment (median 1.627 seconds versus 8.35 milliseconds). Timing runs from the captured date click to the next animation frame after slot DOM insertion. The same dates and measurement method were used; these are four samples per release, not a population percentile. All four fresh-preview switches made zero network requests. After expiry, one verified fresh read took 5.589 seconds, so Google Calendar latency was still visible when the browser preview expired. The month request with seventeen prepared days was 1.693 seconds and 10,155 bytes. Booking/advice state stayed unchanged. Evidence: `evidence/day-switch-readback.json`.

Before the day-switch reuse change, a live read-only sample measured October month availability at 1.556 seconds, compared with the earlier 14.292-second sample; these are individual timings, not latency percentiles. That earlier readback had seventeen eligible dates after routing removal. The saved advice timestamp stayed unchanged across verification visits and a deployment restart. Its next six-hour deadline is 18:25 Europe/Rome on 6 October. The six-hour/restart behavior has automated coverage; a complete six-hour production cycle has not elapsed. Current readback is retained in `evidence/background-readback.json`.

The booking page opens the earliest available date, preserving an explicitly selected date during a refresh. The private service warms a shared calendar snapshot at startup, then refreshes it every sixty seconds independently of website visits. All connected calendars, including hidden, shared and free/busy-only calendars, must return complete results before a new snapshot replaces the previous one. The rolling window includes the ninety-day booking horizon and full weekly workload context. Google free/busy reads use thirty-day windows, avoiding the observed `timeRangeTooLong` rejection; calendar discovery is reused across windows. Provider failure keeps the last complete snapshot only up to its two-minute hard age limit. Account versions, booking destination and host timezone identify a snapshot; configuration and local booking changes invalidate it and wake the worker. A generation check rejects refreshes overtaken by a mutation. Current rules, notice, spacing and feedback still apply at read time.

Month scans trim the shared data to their required workload window and score only the seven eligible days used by the recommendation, avoiding unnecessary work over the full horizon. Fixed date, month, workload and virtual-location matchers compile once per process. Workload scoring clips each event to the scored day before matching its project and type, avoiding repeated classification of events from other days. These changes preserve the same scheduling policy and add no further result cache. The month response includes `firstDateAvailability` and `availabilityByDate`, exposing only public slots and source-age metadata. The browser reuses recent results keyed by date, duration and viewer timezone, shows them immediately after the sixty-second freshness threshold, and rechecks them in the background. While the calendar is visible, its selected day also rechecks automatically before the hard deadline; returning to a visible tab rechecks again. Entering booking details stops preview timers and ignores any earlier recheck response so a stale-offer timeout cannot interrupt the form. Going back to the calendar checks the selected day again. Request time and source age count toward the two-minute hard bound; day changes never extend it. Disappearing selections are withdrawn, valid selections survive revalidation, and late replies cannot overwrite another date. A timer withdraws expired previews even if a recheck fails. Server invalidation clears all browser previews. Booking creation and changes bypass the snapshot and verify current Google conflicts before reserving a slot. Jev workload advice remains on its separate six-hour schedule.

Public booking JavaScript and the booking/privacy stylesheet use the first sixteen hex digits of their SHA-256 contents in the asset URL. The gateway grants a one-year immutable cache lifetime only when that version matches the private asset's complete digest ETag. Unversioned, numeric-version and mismatched assets keep the existing five-minute lifetime; failed asset responses and all page/API responses use no-store. GET and HEAD have matching cache metadata. When changing an asset, update every referencing page to its new content digest; the frontend regression checks the actual release overlay and reference fallback. This reduces repeat-visit asset downloads without caching availability or introducing a persistent slot cache.

The private listener starts after its initial calendar warmup attempt; release health checks require ready calendar previews and allow sixty seconds for startup. A failed initial sync leaves preview reads unavailable until a complete background retry succeeds. The snapshot is held in private-process memory and is rebuilt after a restart; it adds no database schema, persistent event cache or public event details.

Readable subscriptions (`@group.v.calendar.google.com`) that return FreeBusy `notFound` are checked through the same paginated, expanded Events reader. Busy timed events and all-day events in the source calendar timezone remain conflicts; free, cancelled and self-declined events do not. Failed event reads or invalid busy-event times still withhold availability. Missing calendar results, other FreeBusy errors and calendars without event-read access retain fail-closed behavior. Explicit API dates outside the booking page's horizon retain their existing fresh-read behavior.

Google Routes and per-visit Jev travel advice are removed. Configured minimum spacing between meetings remains enforced against calendar conflicts. The private service worker refreshes aggregate Jev workload advice every six hours, using the persisted refresh timestamp across restarts; public visits and settings/timezone/rule saves do not run Jev. An explicit private manual workload refresh remains available. Until a changed policy is refreshed, the configured notice floor and deterministic workload rules apply. The saved eight-hour notice and twenty-minute buffer are unchanged by this implementation.

Current browser overrides live in `public/`; the immutable Node oracle remains in `reference/`. Release packaging overlays these files onto the captured assets and checksums the result. Privacy and private-dashboard text reflect the background cadence and removed routing.

## Layout

- `src/`: native HTTP, persistence, cryptography, scheduling, workload, provider and booking implementations.
- `reference/`: generated SHA-256 identified snapshot of the existing Node source and unchanged browser assets, including its pre-existing local edits. No production secrets or databases.
- `public/`: current booking, privacy and private-dashboard overrides.
- `fixtures/`: synthetic default rules, exact bounded Jev questions and the compressed immutable Node baseline.
- `tests/`: cross-language comparisons, preserved HTTP assertions, local fake-provider failure injection, gateway and release rehearsals.
- `scripts/release.py`: checksum packaging, read-only preflight, consistent SQLite backup, guarded LaunchAgent activation and rollback.
- `evidence/`: retained build/check/test logs, synthetic comparison results, screenshots and local benchmark.
- `dist/`: packaged binary and checksummed frontend assets. Release identity is recorded in `evidence/release-path.txt`.

## Travel time zones

TripIt calendars (case-insensitive name match) infer the host's location per date from timed flight titles such as `XX100 FCO to CUN`. An embedded table of over 150 airports maps airports and hotel cities to IANA zones without network lookups. The configured hours and weekdays apply in each inferred zone; responses label it `hostTimezoneSource: "travel"`. Unknown airports supply no location, while flight conflicts still block availability. Demo mode has no events and is unchanged.

On travel days, origin hours end before departure minus the configured buffer, and destination hours begin after final landing plus the buffer. Overnight, multi-leg and date-line journeys block every instant in transit, including layovers under 24 hours at the connecting airport. A matching hotel check-in makes a connection an actual stay; paired check-in/check-out markers identify the stay's zone by airport/city, or the last arrival when the address is unrecognized. Conflicting hotels, overlapping flights and disconnected itineraries use the normal fallback timezone for the ambiguous date while retaining transit blocks. All conversions use the date-specific IANA DST rules. The first flight's origin applies only on its departure date; a final destination persists for at most 30 elapsed days after arrival, then falls back.

A single host date can have both origin and destination windows; its primary zone is the first ground segment with working hours (otherwise the last ground zone touching that date). For a viewer date spanning host dates with different zones, response metadata uses the host date contributing the most **returned** slots after workload ranking and the response limit. Ties, or no slots, use the first overlapping host date, including closed weekend dates. A window may offer a start only if its host date matches the local date at that instant. This can shorten a fallback workday when the next location has already crossed midnight. The same check applies to rescheduling and retries.

The shared preview and fresh confirmation paths read events from 30 days before the ordinary fetch start (which already includes weekly context), preserving prior arrivals without widening free/busy history. Fresh reads also include up to two adjacent viewer days for zone/date-line boundaries; month scans retain the event history. Free/busy still uses requests of at most 30 days. Booking creation and changes call fresh availability and inherit the same windows and blocks.

`JEV_TRAVEL_TIMEZONES` defaults to on. Set it to `off`, `0` or `false` (case-insensitive) and restart through the existing authorized deployment process to roll back to the previous timezone/slot path. With no relevant TripIt data, existing response JSON and timezone sources are preserved. This switch needs no database migration; ordinary release rollback remains available.

## Holidays and closed dates

Italian public holidays (1 and 6 January, Easter Monday, 25 April, 1 May, 2 June, 15 August, 4 October from 2026, 1 November, 8, 25 and 26 December) and the owner's `closedDates` offer no new times in month, day, booking or reschedule. The date tested is the host's civil date in that day's host zone, and closed days do not use up the weekly load cap. The dashboard edits `observeHolidays` (default on) and `closedDates` (at most 366 `YYYY-MM-DD` dates). `JEV_HOLIDAYS=off`, `0` or `false` disables both without migration.

## Load limits

Each booking counts toward the host’s local date and Monday–Friday workweek at its own start time. Availability and the final booking check infer that location from the itinerary, falling back to the host time zone when the location is unknown. A later flight or a different viewer time zone cannot move an earlier booking into another day or week. An unfinished move uses the location at each start separately and counts once within a shared week.

Before applying the limits, the scheduler removes times that conflict with local reservations and their buffers, even when the calendar provider has yet to show the event.

In capped load modes, pending and confirmed bookings count against both the daily cap of their host civil day and the weekly cap. Cancelled and failed bookings count against neither. An unfinished reschedule holds its old and new day until it is settled. Rescheduling and same-key retries discount only the stored booking itself, chosen by the server, while calendar conflicts still apply. The stored booking also keeps one place on each day it holds, however the week ranks later, and a saved move or pending creation retries at its exact time. Every other rule, including conflicts, hours, notice and closures, is checked again. A link that skips load limits is unaffected, and its bookings count against the public limits.

## Link previews

`/` carries description, Open Graph and Twitter tags that point at `https://book.jaack.me/assets/og.png` (1200x630, content digest in the URL).

## Guest language and error codes

`/` and `/manage` show Italian when the browser's first language is Italian (`?lang=it` or `?lang=en` overrides). Errors a guest can meet keep their English `error` text and add a stable `code` (`src/guest.rs`); the pages translate the code and show a generic message for an unknown one. `public/assets/manage.js` overrides the frozen reference script.

## Booking types

When a valid `bookingTypes` setting is stored and `JEV_BOOKING_TYPES` is enabled (the default), the public form requires a choice under “What is this for?”. Each type routes new events to its configured Google account and calendar. Public responses expose only ids and labels; the session-protected owner dashboard lists destinations and flags disconnected accounts. Availability still checks every calendar of every connected account. A destination must be connected and its calendar writable (`writer`/`owner`), or `primary`.

The setting is a JSON array of 1–10 objects, for example:

```json
[{"id":"personal","label":"Personal","accountId":"<connected Google account id>","calendarId":"primary","default":true}]
```

Ids are unique, match `^[a-z0-9][a-z0-9-]{0,31}$`, and labels contain 1–40 characters on one line. Account/calendar ids must be non-empty strings. Exactly one entry must have `default: true`; other entries may omit `default` or use `false`. Unknown keys reject the whole list. See `deploy/booking-types.example.json` for a two-type placeholder configuration. Missing/null request types use the default, including older clients; invalid request types fail before provider calls. The type participates in idempotency comparisons.

Use `DATABASE_PATH=/absolute/path/to/database.sqlite jev-calendar --set-booking-types /private/path/types.json` to validate and atomically save the list. This prints only ids and labels. `--show-booking-types` prints the stored JSON for owner inspection; it contains destination identifiers, never tokens. Both commands follow the offline `--backup` path and do not start a listener. Existing live-state guards still apply.

For rollback, set `JEV_BOOKING_TYPES=off`, `0`, or `false` (case-insensitive) and restart through the authorized release process. Disabled, absent or invalid configuration preserves legacy config/payload behavior: new bookings use `googleBookingAccountId` and `primary`, storing NULL type/calendar. Startup adds nullable `booking_type` and `calendar_id` columns idempotently without changing old rows. Existing bookings always retain their stored account/calendar during view, retry, reschedule and cancellation, even after rollback or after their type is removed; legacy NULL calendars mean `primary`. To switch Personal to the account’s primary calendar, change only its `calendarId` to `"primary"` and reload the configuration with the CLI; existing bookings keep their original destination.

After deployment authorization, the release sequence is: build and validate, take a consistent backup with `--backup`, run `--set-booking-types` against the **live DB** with the private configuration, verify the stored list with `--show-booking-types`, then restart through the guarded release process. Verify public choices, owner destination/connection status and preview readiness after restart. Retain the backup and previous release. Configuration files containing real destinations stay outside Git.

## Meeting brief

The booking form on the public and personal pages asks "What should we decide?" (required, one line, at most 240 characters, English or Italian). The answer is stored with the booking on the owner's Mac. It is never copied into the Google event or invitation, because guests choose the attendee address and free text there could be used to send unwanted mail, and no public response returns it. Earlier releases ignore the added column, so rollback needs no migration. Past notes and open tasks are added by the morning routine, outside this repository.

The private dashboard lists up to 100 upcoming meetings (time, guest, topic and answer) from the owner-only `GET /api/meetings`. It reads the stored booking, so a time changed directly in Google Calendar shows there only after the booking is next opened.

The morning routine reads the answer from the JAACK OS bookings API by adding `include=brief` to the list or single read. Without it, responses are unchanged.

## Personal links

The dashboard makes a link for one named guest: topic, length (30, 45 or 60 minutes), booking type when types are configured, and whether it can go past the load limits. It expires after 14 days, can be revoked, and works for one booking. The token travels in the URL fragment, is signed with its own HMAC domain and is never stored; the dashboard derives it again. The owner API (`/api/invites`) exists only on the private listener. The dashboard lists the newest 100 links and every older one that could still book, so it can always be revoked.

The guest opens `/#i=<token>` and sees their name, the topic and a fixed length. Times, length, booking type and load-limit skipping are decided by the server from the stored link; holidays, conflicts, buffers, notice and travel days still block. A cancelled or failed booking frees the link until it expires, and rescheduling keeps the original permission. A link made for a booking type that is no longer configured (including while booking types are disabled) cannot book: the guest is asked to request a new link, and the dashboard shows it as unavailable and still lets you revoke it. While the booking made with a link is unconfirmed, the guest is told to contact you (with no public-page shortcut) and the dashboard says “Not yet confirmed”; retrying the same request, cancelling and failure behave as before. A link that cannot book says why and offers the public page as a separate visit. Earlier releases ignore the new table and column, so rollback needs no migration; on an earlier release links show the public page and public rules.

## Build and validate

Rust 1.93.1 is pinned. Cargo.lock records the exact resolved dependencies. Keep compilation to two jobs on the shared Mac. Python 3.12 or later restores the captured Node test oracle on a fresh checkout and rejects modified reference files. Build outputs, release packages, credentials, SQLite databases and private backups are excluded from Git; retained raw evidence stays local.

```sh
python3 scripts/restore_reference.py
cargo build --locked -j 2
cargo fmt --all --check
cargo clippy --locked --all-targets -j 2 -- -D warnings
cargo test --locked -j 2
node tests/differential.mjs
node tests/http-compat.mjs
node --test --test-concurrency=1 tests/providers.mjs
node --test tests/gateway.mjs
node --test tests/frontend.mjs
cargo build --release --locked -j 2
python3 tests/release.py
```

Node is used only as a test oracle and retained rollback implementation. The Rust services execute no Node process. The preserved Node baseline passed all 80 tests and syntax checks. Rust validation passed four native unit tests, 5,932 deterministic comparisons across nine timezones/DST dates, six preserved HTTP compatibility tests, fifteen fake-provider integration tests, one gateway suite, nine release/reference rehearsal tests and fourteen frontend regressions. Tests use disposable SQLite databases, synthetic credentials and loopback providers.

The fake-provider suite verifies hidden/shared calendars, pagination, 50-calendar free/busy batching, incomplete-provider fail-closed behavior, single-use OAuth and pinned owner, stale refresh rejection, original event/account/Meet preservation, ETag changes, attendee updates, creation/cancellation lost-response recovery, conflicting guests, local confirmation failure, restart recovery and SIGTERM drain. Gateway coverage checks route/method isolation, origin/host/header/body validation, credential stripping and rate limits.

## Run an isolated demo

Choose an unused loopback port outside 3030/3031. Default demo mode uses synthetic calendars and makes no provider requests.

```sh
PORT=13030 DATABASE_PATH=.local/demo.sqlite \
APP_ENCRYPTION_KEY=synthetic-demo-key DEMO_MODE=true \
APP_BASE_URL=http://127.0.0.1:13030 JEV_ASSET_ROOT=reference/public \
target/release/jev-calendar --private
```

The existing environment names are preserved: PORT, PUBLIC_PORT, PUBLIC_HOST, INTERNAL_ORIGIN, APP_BASE_URL, DATABASE_PATH, APP_ENCRYPTION_KEY, DEMO_MODE, NODE_ENV, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_ROUTES_API_KEY, TYPESAFE_API_KEY, JEV_JAACK_OS_READ_TOKEN and JEV_JAACK_OS_WRITE_TOKEN. JEV_ASSET_ROOT selects immutable assets. Production ports and the production data directory require JEV_ALLOW_LIVE_STATE=1. Local fake provider overrides require explicit test mode, HTTP loopback and no live-state permission.

## Intentional behavior difference

Google creation now has a deterministic event identity persisted before dispatch. A lost creation response, restart or local confirmation failure leaves a pending reservation and reads Google before retrying the same identity. This avoids blind duplicate dispatch; it does not promise exactly-once delivery. Changed payloads under the same request key are rejected. Legacy ambiguous creations without a stable event identity require reconciliation before replay.

All provider awaits occur outside SQLite transactions. Account changes and booking mutations share one asynchronous lock. Token refresh has version checks before and after dispatch. Public mode never opens the booking database.

## Release and rollback

```sh
python3 scripts/release.py package
python3 scripts/release.py inspect --database /absolute/path/to/database.sqlite
python3 scripts/release.py backup --database /absolute/path/to/database.sqlite --destination /new/private/backup.sqlite
```

The package contains a release binary, captured assets with current frontend overrides, lockfile, toolchain record, launch wrappers and SHA-256 manifest. Wrappers read the existing private .env in its existing checkout; secrets are not copied into the package. The Cloudflare Tunnel, Tailscale owner origin, OAuth redirect and ports remain stable.

After production cutover authorization, use the verified release path and actual production database:

```sh
python3 scripts/release.py switch --live --release /absolute/path/to/release --database /absolute/path/to/database.sqlite
```

Activation verifies baseline/release hashes and unresolved-operation guards, saves exact existing LaunchAgent plists, stops the public gateway before the private service, waits for process exit, rechecks intents, takes a consistent backup, changes the existing two LaunchAgents and checks both backends. It never starts Node and Rust together as production writers. Failed activation restores the retained launch configuration only when current state passes reconciliation guards. If draining or reconciliation fails, services stay blocked for inspection rather than forcing a kill or replay.

```sh
python3 scripts/release.py rollback --live --destination /absolute/path/to/cutover-directory --database /absolute/path/to/database.sqlite
```

Rollback restores the retained Node or Rust backend using the current compatible database, including bookings made after cutover. The initial Node cutover directory predates backend metadata and remains supported. It never overwrites current state with the pre-cutover backup. Pending bookings, pending changes and uncertain/pending JAACK OS journal entries block switching until reconciled. An authorized live acceptance and the proposed 48-hour observation period remain separate release outcomes. Retain Node and rollback materials until those outcomes are recorded.

## Browser and performance evidence

The unchanged pages were exercised in the Codex in-app browser at its initial 1265 x 712 viewport, 1024 x 768 and 390 x 844. Demo create, reschedule, cancellation and invalid capability error were verified, with no observed console warnings/errors. Screenshots are in evidence/ui-*.jpg. Owner OAuth/provider behavior is covered with fake providers; no physical device or owner sign-in was requested.

A single local sequential demo benchmark after warmup measured 100 availability requests per backend: Node p50 7.28 ms, p95 10.32 ms and RSS 253 MiB; Rust release p50 2.31 ms, p95 2.85 ms and RSS 14 MiB. Both made zero provider calls. These figures describe this synthetic run, not live end-user performance. See evidence/performance.json. Google Routes quotas and external request latency remain relevant.
