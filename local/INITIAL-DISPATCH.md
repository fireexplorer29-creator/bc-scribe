# Initial Dispatch

The BC entry point (`local/bc-worker.mjs`) exports the Initial Dispatch Durable Object alongside the stock Worker with BC safeguards. Legacy processing is the default. The saved dashboard preference does not activate Initial Dispatch. The active mode and runtime enable flag come from the Worker environment.

The first authenticated, allowlisted webhook starts a 120-second window. Complete dispatches can proceed immediately. Missing or incomplete transcripts can trigger up to three lookups of the exact call, at 30, 60 and 90 seconds. The original receipt time survives duplicate delivery. A candidate that needs formatting can use one budgeted AI request. Automated publication requires a verified map, an eligible category, Brazoria County coverage, and explicit publishing settings. Ambiguous candidates can be held in the private Initial Dispatch review tab. The existing combined gas-leak/hazmat classifier routes to review until it can distinguish upstream's split categories. An explicit second tone can add one comment to a uniquely matched published incident.

## Local validation

Build with `node local/build-worker.mjs`. Run the `local/test-initial-*.mjs` scripts with Node 22.5 or newer and run `python3 local/test-initial-infrastructure.py` with Python 3.11 or newer. The tests use mock providers and isolated storage.

## Isolated staging and cutover

Use a separate Worker, D1 database, KV namespace, and Durable Object namespace. The disabled infrastructure example documents the binding and class; choose the migration tag to fit the staging Worker's actual migration history. Start with automatic publishing and paid AI disabled. Test the installed ThinLine version's webhook and exact-call response, alarms, authenticated review, map preparation, and failure handling before using external publishing credentials.

The review tab reports local queue and publication blockers. A clean report does not establish that external jobs or requests have drained. Confirm the drain before any production mode change. Production credentials, bindings, and active mode stay in place until a separate cutover.
