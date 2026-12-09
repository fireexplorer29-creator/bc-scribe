# BC Scribe rebuild

This branch starts from TLR Scribe upstream commit `c972796`. Use the public safety profile and the Brazoria County reference files in this directory. Draft PR #33 is the reference for production behavior during the rebuild.

## Validate locally

Run `node tests/run-all.mjs` with Node 22.5 or newer. The suite mocks network calls and uses temporary or in-memory storage. It covers webhook intake, waiting for a tone transcript, rendering incident times, and creating and scheduling drafts. Then run `node local/test-draft-intake.mjs` to test the BC draft flow with a simulated ThinLine endpoint. Both suites run without production storage or credentials.

Build the guarded Worker with `node local/build-worker.mjs`, then run `node local/test-publishing.mjs`. For BC use, the entry point is `local/bc-worker.mjs`, which loads the generated Worker and exports the Initial Dispatch Durable Object. The stock entry point remains available for upstream regression tests.

For an isolated Worker test, use a separate D1 database and KV namespace. Set `TIMEZONE=America/Chicago`, `COVERAGE_COUNTIES=Brazoria County, TX`, `AUTO_POST_COUNTIES=Brazoria County, TX`, and `AUTO_POST=off`. Use synthetic webhook payloads, leave publishing credentials and live ThinLine credentials unset, and leave cron triggers and workflow scheduling disabled. Trigger transcript-poll tests explicitly against a mock endpoint.

## Rebuild sequence

1. Verify draft intake and delayed transcripts with the stock Worker and BC reference data.
2. The guarded build checks category settings and county on scheduling and again when a post is due. Missing or stale classifications, sensitive categories, and official weather alerts require owner review. The mocked suite tests these gates and the upstream version claim against concurrent cron runs.
3. Initial Dispatch and its per-request budget controls are available for isolated testing. See [Initial Dispatch](INITIAL-DISPATCH.md) for the test commands and what remains before a cutover.

Existing Workers, their settings and credentials, and their storage remain in place during these stages.
