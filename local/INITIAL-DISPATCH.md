# Initial Dispatch Mode — staged implementation

Owner-approved direction: one initial notification with an attached map; no ongoing incident tracking or follow-ups. Keep full upstream mode available. Do not activate this foundation in production.

## Stage 1: intake foundation

- Accept only authenticated, allowlisted ThinLine webhooks when eventually wired into the existing handler. The helper assumes authentication and channel filtering have already happened.
- A usable initial transcript requires zero retrievals. Otherwise reserve up to two exact-call GET requests, due at 30 seconds and no sooner than 60 seconds from receipt (and 30 seconds after the first attempt). Existing minute cron would make actual timing approximate.
- ThinLine documents GET /api/public/v1/transcripts/{callId}: https://github.com/Thinline-Dynamic-Solutions/ThinLineRadio/blob/main/docs/public-api.md. The server implementation returns a single object with callId, systemRef, talkgroupRef and transcript. Verify all three IDs; no list endpoint or fallback.
- D1 primary key prevents duplicate intake; conditional updates reserve attempts before network access. No redirects, retry loops or AI calls. Five-minute pending expiry is a proposed fail-closed default. A late or unavailable transcript is skipped. The separate staging table is not yet connected to any live route or scheduler.
- Ready records are temporary inputs for the next stage, not posts. Before production wiring, add bounded retention for ready/terminal rows, erase raw payloads on completion, enforce freshness on all paths, and expose status in the private dashboard. A call ID is not an incident ID; separate dispatches for the same event need additional conservative deduplication.

## Next stages

1. Integrate mode selection, webhook authentication/allowlist, exact-call scheduler, retention, and no legacy poller/AI dispatch in initial mode. Verify actual webhook and single-call API behavior on the installed ThinLine version with a redacted fixture.
2. Build a bounded single-request formatter with no tool loop, budget reservation, privacy screening and owner review/exclusion for uncertain or sensitive content. Preserve local rules and verified listening links. Never publish raw transcripts.
3. Reuse existing map/image worker, category/county/age gates, post records and owner toggle. Hold unresolved maps; no automatic incident follow-ups. Prevent duplicate posts and ambiguous Facebook retries. Test with mocked external services, then owner-approved deployment with AUTO_POST off.

No production configuration changes, real API calls, Facebook posts or upstream source changes in stage 1.
