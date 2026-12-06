# Initial Dispatch Mode — staged implementation

Owner-approved direction: one initial notification with an attached map; no ongoing incident tracking or follow-ups except the explicit second-tone comment. Keep full upstream mode available. Do not activate this foundation in production.

## Stage 1: intake foundation

- Accept only authenticated, allowlisted ThinLine webhooks when eventually wired into the existing handler. The helper assumes authentication and channel filtering have already happened.
- The stage-1 helper treats readable initial text as ready. Otherwise reserve up to three exact-call GET requests, targeted at 30, 60 and 90 seconds from receipt, with at least 30 seconds between attempt starts. Existing minute cron would make actual timing approximate.
- ThinLine documents GET /api/public/v1/transcripts/{callId}: https://github.com/Thinline-Dynamic-Solutions/ThinLineRadio/blob/main/docs/public-api.md. The server implementation returns a single object with callId, systemRef, talkgroupRef and transcript. Verify all three IDs; no list endpoint or fallback.
- D1 primary key prevents duplicate intake; conditional updates reserve attempts before network access. No redirects, retry loops or AI calls. Pending retrievals expire at 120 seconds from receipt. A late or unavailable transcript is skipped. The separate staging table is not yet connected to any live route or scheduler.
- Ready records are temporary inputs for the next stage, not posts. Before production wiring, add bounded retention for ready/terminal rows, erase raw payloads on completion, enforce freshness on all paths, and expose status in the private dashboard. A call ID is not an incident ID; separate dispatches for the same event need additional conservative deduplication.

## Required information before publishing

Owner clarification: the webhook is a trigger, not permission to post. The notification must contain a supported incident type/context and a sufficiently specific, verified incident location for the map (address, named intersection, or other unambiguous dispatch location). Do not infer an address from a department, talkgroup, or caller identity.

- If the initial webhook lacks a usable transcript, wait for the first scheduled retrieval. If it supplies sufficient incident information, avoid unnecessary retrievals.
- If a retrieval is missing or incomplete, allow the next retrieval at the configured delay (30, 60, 90 seconds). Never exceed three retrievals per original webhook/call. Stop the retrieval schedule as soon as sufficient information is obtained. Do not start a continuing poller or reset the counter on duplicate delivery.
- A readable transcript is not necessarily a complete dispatch. The stage-1 helper currently marks readable text ready for downstream processing; it does not assess semantic completeness or authorize publication. Before wiring it live, implement the incomplete-information retry decision without introducing a repeated paid AI tool loop. If completeness cannot be established cheaply, preserve the single-request budget and hold the result for owner review rather than guessing.
- If the final permitted retrieval still lacks required dispatch information, discard; preserve owner review for usable but ambiguous or sensitive incidents. No generic automatic dispatch notice, invented location, or map based only on a city centroid.
- A later transmission can have a different call ID. The exact-call endpoint does not retrieve such transmissions. Any future bounded correlation of additional calls must be explicitly designed and tested; never silently broaden the search to unrelated traffic.
- After classification and location validation, generate the map, apply all existing privacy, category, coverage, age and owner controls, and attach the map to the same Facebook notification. No incident follow-up posts.

Acceptance tests for the live integration: complete webhook (zero lookups), missing initial transcript then complete first lookup (one), missing or incomplete first lookup then complete second (two), missing or incomplete first two lookups then complete third (three), incomplete final lookup (discard), no retrieval after sufficient information, wrong call identity (no use), unknown or ambiguous location (hold), map failure (hold), sensitive incident (existing exclusion/review policy), duplicate webhook and overlapping scheduler runs (no duplicate publication).

## End-to-end deadline (owner requirement)

The owner revised the earlier 60-second deadline to 120 seconds. This supersedes the five-minute pending expiry for live Initial Dispatch Mode. Target automatic Facebook publication with attached map within 120 seconds of the original webhook receipt. The deadline is not reset by a duplicate webhook, transcript retrieval, scheduler retry, or formatter start.

- Proposed timing: first lookup at +30s, second at +60s, third at +90s, only when needed. Begin processing immediately when sufficient context/location is available. Reserve the remaining time for one bounded AI request if necessary, map creation, and publication. After a successful final retrieval, only the remaining portion of the 120-second deadline is available for formatting, map generation and Facebook. Hold or discard if safe publication cannot fit.
- Existing one-minute cron and five-minute GitHub dispatch cannot reliably satisfy this deadline, especially the third retrieval plus processing. Design and test event-driven orchestration (for example a per-call Durable Object alarm, subject to plan/limits and cost verification) before enabling the mode. Do not use long CPU-bound waits or continuous transcript polling.
- Carry an absolute deadline through every stage, enforce timeouts within remaining time, and never initiate an automatic Facebook publish after expiry. A third-party request accepted before the deadline can still complete late or have an ambiguous outcome; do not promise an externally guaranteed completion time or retry an uncertain publish automatically.
- If information, map, budget, privacy checks or owner approval are not ready within the deadline, hold/skip rather than bypass safeguards. Owner-reviewed posts are explicitly outside the automatic publication deadline. Existing configurable automatic posting delays must be reconciled with this mode without overriding safety holds.
- Stage 1 code uses 30/60/90-second retrieval intervals and a 120-second pending expiry. It still has no end-to-end publishing deadline or live scheduler. Implement the absolute deadline together with event-driven integration and regression tests before live use. Test delayed delivery, slow dependencies, duplicate deliveries, expired work, and uncertain Facebook outcomes with a fake clock and mocked services.

## Immediate processing and terminal discard (owner clarification)

- If the original webhook contains sufficient supported incident context and location, begin formatting, map generation and publishing checks immediately. No mandatory waiting period, no transcript retrieval, and no ordinary scheduled auto-post delay in this mode. Existing master toggle, privacy exclusions, sensitive owner review, and other safety gates remain mandatory.
- Missing/unreadable transcript: retrieve the exact original call at +30s and, if necessary, +60s and +90s. Stop retrieving as soon as sufficient information is available. Three requests maximum; no fourth lookup at +120s.
- If no usable transcript or other sufficient dispatch information is obtained within the allowed attempts/time, terminally discard the candidate, rather than creating a review draft or retaining it for later processing. Discard earlier if all three attempts fail. Keep only a minimal deduplication/status record (call identity, attempt count, timestamps, terminal reason); erase the payload. No late webhook or retry may reopen the same call.
- Distinguish missing information (discard) from a usable but ambiguous/sensitive incident or map failure (existing owner review/exclusion policy). No automatic publication after +120s. Do not bypass safety gates to meet the deadline.
- Stage 1 skips failed third retrievals and clears their payloads; live deadline enforcement, semantic completeness, immediate formatting/publishing and retention still require implementation and tests.

## Explicit second-tone comment exception (owner requirement)

The owner authorizes exactly one kind of automatic follow-up in Initial Dispatch Mode: a second-tone comment on the original published Facebook post. This supersedes the blanket no-follow-up rule only for this exception.

- Trigger only from a new authenticated, allowlisted webhook on the same system and TGID as an original incident. Require an explicit second-tone announcement in usable dispatch evidence, not merely a repeated tone, second webhook, or matching channel. If transcript is missing, use the same bounded retrieval policy (at most three exact-call requests at +30s/+60s/+90s, within the new webhook's 120-second deadline).
- Match to a recent, unambiguously identified original published incident with a stored Facebook post ID. System/TGID alone is not proof when there are multiple possible incidents; require compatible dispatch evidence and fail closed on uncertainty. Establish and test a bounded matching window before live activation; do not assume indefinite association.
- Add exactly the plain-text comment `**second tone**` (literal asterisks; Facebook comments do not render Markdown bold). No new post, map, general incident update, continuous polling, or repeated AI tool loop. Do not create a new initial notification for a recognized second-tone event when no safe original-post match exists.
- Preserve the owner automatic publishing toggle, privacy exclusions and applicable category/owner safeguards. Store minimal comment status and original post linkage. Atomically reserve the one permitted second-tone comment per original post before calling Facebook. Do not retry an ambiguous Facebook response or comment after the new webhook's deadline. No automatic comment on a draft, discarded alert, or unpublished post.
- Test explicit second tone, ordinary repeated dispatch, different system or TGID, ambiguous candidate posts, missing original Facebook ID, duplicate deliveries, concurrent comment attempts, master toggle off, excluded incidents, expired candidates and uncertain Facebook outcomes with mocked services.

This exception is specified only; implementation and live testing are pending.

## Stage 2a: scoped alarm and deadline foundation

The intake helper now accepts an injected synchronous completeness predicate and a scoped per-call alarm adapter. It schedules only the next due retrieval, stops retrieval alarms when ready or discarded (stage 2b retains a deadline-only cleanup alarm while downstream work is active), preserves the original deadline, and rejects retrieval results arriving after expiry. It arms recovery before network access and keeps attempt reservations consumed on interruption. Tests use a synthetic completeness predicate and fake clock/alarm; this is not the production incident classifier or a deployed Durable Object. The actual Cloudflare alarm binding, authentication/allowlist wiring, ready-work claim, formatter, map and publication remain pending. No production mode switch yet.

## Stage 2b: single-use downstream handoff

A ready call can be claimed for processing once, and a processing call can reserve one publication attempt before its original deadline. The reservation is internal coordination, not authorization; the existing privacy/category/map/owner checks must run before it. A deadline-only watchdog (not a transcript poll) clears abandoned payloads. Terminal outcomes erase raw text. A timed-out publishing reservation is marked uncertain, never automatically retried; confirmed late success can resolve status without another publish. The actual Facebook post ID linkage, incident-level deduplication, second-tone comments, bounded terminal retention and real publisher are still pending. The staging table has not been deployed; do not use this revised schema against an existing production table without migration.

## Stage 2c: opt-in mode boundary

The generated Worker now recognizes the Cloudflare-only BC_PROCESSING_MODE=initial flag, defaulting to legacy when absent. Initial mode routes authenticated, allowlisted webhooks to a per-call internal BC_INITIAL_DISPATCH Durable Object binding, rejects already saved legacy calls, and prevents fallback into legacy intake. Missing binding fails closed (503). The initial-mode scheduler skips legacy transcript/context polling, AI wakes, GitHub dispatch, scheduled legacy publishing, prayer/insights and other incident maintenance; D1 cleanup and settings rotation remain. Legacy MCP processing is disabled in initial mode, while owner review remains available. The manual status endpoint no longer lists transcripts in this mode. The actual Durable Object class/binding and downstream publisher are not installed yet. **Do not set BC_PROCESSING_MODE=initial in production until all remaining stages pass and owner approves.** Test using mocked binding only. No configuration changes.

## Stage 2d: Durable Object lifecycle

Added the per-call Durable Object class and exported it from the Worker entry point. The object stores only the call identity in its own storage; D1 holds the temporary intake payload and atomic state. A recovery alarm is armed before enqueue; alarms are scoped to that call, use the original receipt deadline, and stop retrieval on readiness. A single deadline watchdog remains for abandoned work. Serialized object events and the D1 single-use claim prevent duplicate downstream invocations. Switching out of initial mode cancels pending work and clears payloads; interrupted publication is marked uncertain. The class accepts injected completeness and ready-work handlers for tests. The exported production class deliberately returns 503 until those handlers are implemented and connected; it is not a usable production intake yet. No namespace binding or migration is added to the live configuration. Mocked lifecycle tests cover restart, duplicate delivery, three retrievals, early completion, expired intake and mode cancellation.

## AI cost monitor

The private review dashboard has a manual-refresh AI Costs tab using the existing budget ledger. It separates settled conservative estimates from outstanding reservations, shows today's remaining $0.25 budget, month-to-date totals, daily history and average per settled request. It makes no AI calls and performs no database writes. Historical ledger rows lack token counts and alert attribution; the monitor explicitly reports these as unavailable rather than inferring them. Add usage telemetry to the new formatter's settlement path before showing actual token totals or per-alert averages. This is not a provider invoice or billing cap.

## Next stages

1. Integrate mode selection, webhook authentication/allowlist, exact-call scheduler, retention, and no legacy poller/AI dispatch in initial mode. Verify actual webhook and single-call API behavior on the installed ThinLine version with a redacted fixture.
2. Build a bounded single-request formatter with no tool loop, budget reservation, privacy screening and owner review/exclusion for uncertain or sensitive content. Preserve local rules and verified listening links. Never publish raw transcripts.
3. Reuse existing map/image worker, category/county/age gates, post records and owner toggle. Hold unresolved maps; no automatic incident follow-ups except the explicit second-tone comment. Prevent duplicate posts and ambiguous Facebook retries. Test with mocked external services, then owner-approved deployment with AUTO_POST off.

No production configuration changes, real API calls, Facebook posts or upstream source changes in stage 1.
