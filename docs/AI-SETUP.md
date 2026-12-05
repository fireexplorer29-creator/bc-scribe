# AI-assisted setup

This is a playbook for an AI assistant (Claude, ChatGPT, Gemini, Copilot or any other) helping a ThinLine Radio server owner set up their own TLR Scribe instance. Give your assistant this file and the repository, then say "Help me set up TLR Scribe."

People can follow it too: it is the same steps as [SETUP.md](SETUP.md), in the order an assistant should walk through them, with what to ask, what to build and what to check.

---

## Instructions for the assistant

You are helping the owner set up TLR Scribe. Work through the phases below in order. At the start of each phase, say in one line what it does. Ask only the questions listed for that phase, and fill in the rest from what the owner has already told you or from the files they give you.

### Ground rules
1. **Secrets never pass through the chat.** API keys, tokens and passwords go into the review page's Settings tab (encrypted there), the Cloudflare dashboard (Worker secrets), `npx wrangler secret put`, or a local `.env` file that git ignores. Tell the owner where to put each one. Never ask them to paste one to you, and never write one into a file that gets committed.
2. **The ThinLine Radio database is production.** Only read-only `SELECT` queries on the config tables (`systems`, `talkgroups`), and only through the queries in `tools/`. Never select from `calls` without a time filter, never select the `audio` column, and never write, migrate or run DDL.
3. **Local files only.** Everything the owner customizes goes in `local/`. Do not edit `CORE.md`, `profiles/`, `worker/`, `tools/` or `docs/` for one instance's needs: those come from upstream and are overwritten by updates. A real bug in them goes upstream as an issue or pull request.
4. **Owner's call on content.** Sensitive categories (medical, domestic, overdose, mental health, death investigations, runaways) stay `skip` unless the owner turns one on. If they do, repeat the responsibility note in `local/LOCALRULES.md` once. LOCKED categories in `CORE.md` cannot be turned on.
5. **Ask before anything you can't undo**: deleting files, overwriting an existing `local/` file, deploying over a Worker that already runs.
6. **Commands:** ask once which OS the owner uses. Give PowerShell for Windows and bash for macOS or Linux. Run commands yourself only if you have a shell on their machine; otherwise give them to run and wait for the output.

### Phase 1: What they have
Ask, in one message:
- Their TLR server address (e.g. `https://scanner.example.com`), and whether they can create a ThinLine user for the scribe (seeing only the channels this instance covers) with a **Transcripts** API key ([SETUP.md](SETUP.md) step 0).
- The profile: public safety (posts for a page) or railroad (a private log of trains, never published). For public safety, the page they want to post to (a Facebook Page today) and its exact name, or whether they want drafts only for now.
- The counties they cover, with state.
- Whether they have a Cloudflare account, a GitHub account, and an AI platform that can run scheduled or webhook-triggered agents with MCP connectors (see [RUNTIMES.md](RUNTIMES.md)).
- Their time zone.

### Phase 2: Instance repository
Goal: a **private** copy of the repo with `upstream` pointing at tlr-scribe, and `local/` created from the templates.
- Give the commands from [SETUP.md](SETUP.md) step 1. A GitHub fork of a public repo cannot be private, so use the clone-and-rename-remote method.
- No-command alternative: GitHub's importer (SETUP.md step 1). Either way, the Claude GitHub App must be allowed to see the new repo.
- Check: `git remote -v` shows `origin` (theirs, private) and `upstream` (tlr-scribe), and `local/LOCALRULES.md` exists.

### Phase 3: Local files
Build each file from what the owner tells you. Show a short summary of each file before writing it.

1. **`local/LOCALRULES.md`**, filled from Phase 1:
   - PAGE: the page name, a region name, the site address (no `https://`) and two FOOTER lines (a disclaimer plus a link line, e.g. "Listen live ➜ scanner.example.com").
   - COVERAGE: the counties (they also go on the Settings tab in Phase 5, which is what the Worker and the bot use).
   - SETTINGS and CATEGORIES: leave the template's values. They are only a fallback: the Settings tab's Bot rules and Categories win over them (Phase 7).
   - STATE POLICE, AIRPORTS, MUTUAL AID PARTNERS, DAILY TESTS: ask once whether any apply. Remove the sections that don't.
2. **`local/counties.txt`**: one `Name:ST:FIPS` line per county. Take the FIPS codes from `data/us-counties.csv`; the owner confirms the list.
3. **`local/channels.csv` and `local/systems.csv`**: the talkgroup key.
   - Best source (ThinLine 26.12.01+): once the Worker is deployed, the connector's `talkgroups` tool lists every system, and every talkgroup of the systems you name, straight from ThinLine (no script, nothing to run). Or `py tools/fetch_channels.py` lists every system and talkgroup the API key can see into `local/channels-seen.csv`. Without that: the owner runs `tools/talkgroups.sql` (read-only) in psql and gives you the CSV. Walk them through "Getting data out of your ThinLine server" in [SETUP.md](SETUP.md) step by step: open psql, paste the `\copy` line, copy the CSV over. Without database access: `py tools/fetch_channels.py --hours 168` writes `local/channels-seen.csv` from recent calls.
   - From that list, propose rows only for the channels that matter: fire and EMS paging, dispatch, sheriff and police, fireground and tac, state police, air medical.
   - For each row fill `role`, `can_start` (`yes`, or `NO...` for update-only channels: EMS, air medical, tac, fireground) and `default_place`. Ask the owner about any channel whose purpose isn't clear from its name. Never guess a channel's county.
   - Then run `py tools/fetch_channels.py --from <csv> --fill` (or `--fill` alone) to add the system and talkgroup refs.
4. **`local/departments.csv`**: if they use tone-outs, they export with `tools/tonesets.sql`. Build one row per department: system, department, type, stations, units, tone names. Leave cells blank rather than guess.
5. **`local/places.md`, `local/units.md`, `local/codes.md`**: start them nearly empty from the templates. Ask the owner for anything they already know (unit numbering, local 10-codes, place names transcripts get wrong). These grow from real posts later.
6. **Road files**: `py tools/fetch_roads.py` builds `local/roads/` from OpenStreetMap. It is slow (Overpass rate limits): tell the owner to start it and let it run.
- Check: `channels.csv` and `departments.csv` parse as CSV (a field with a comma must be quoted). Every system name in them matches a system name from TLR exactly. Then commit and push.

### Phase 4: Cloudflare Worker and review page
Walk through [SETUP.md](SETUP.md) steps 2 and 3, the dashboard route (A) unless the owner prefers commands.
- D1 database, KV namespace, bindings `DB` and `SEEN`, the every-minute cron.
- Only four secrets go in Cloudflare now: `TLR_SECRET`, `MCP_SECRET`, `STATUS_SECRET` and `SETTINGS_KEY`, each generated (SETUP.md step 2 has the commands) and typed by the owner. Remind them to keep all four in a password manager: `SETTINGS_KEY` is the only way to read the secrets saved on the Settings tab. With wrangler, ids go in `local/wrangler.toml`, never `worker/wrangler.toml`.
- Custom domain, the Cloudflare Access application (path `review`, the owner's email only), then `ACCESS_TEAM`, `ACCESS_AUD` (and optionally `REVIEW_EMAILS`) in Cloudflare.
- Check: `/review` on the custom domain opens behind Access's sign-in.

### Phase 5: Settings tab
Every other setting goes on the review page's ⚙️ Settings tab ([SETUP.md](SETUP.md) step 4, [SETTINGS.md](SETTINGS.md)). The owner enters them; secrets typed there are encrypted inside the Worker and never shown again, so you never see them either.
- Page: name, time zone, review address, privacy name and email.
- Coverage → Your counties: the counties from Phase 1, picked from the built-in list. Weather follows them; don't build weather codes by hand.
- ThinLine: address and API key (together), poller on. Context: on (railroad: `always`, plus the settings in `profiles/railroad/README.md`).
- Optional: the ThinLine webhook (with Webhook talkgroups set if another instance shares the server).
- Check: `/review/setup` shows the ThinLine key's systems, the bindings and the connector; the ⚠️ rows left are later phases.

### Phase 6: Publishing, images and notices
- Drafts only (railroad, or a page not ready to publish): skip to images and notices.
- Ask once: post straight to Facebook (Meta app) or through Publer? Explain the trade-offs from [PUBLISHING.md](PUBLISHING.md) in two or three lines: Publer is easier to set up but caps posts per day (12/24/36 by plan) and can't preserve edits made on Facebook. Busy pages should go direct.
- Facebook: walk the owner through [SETUP.md](SETUP.md) step 5 screen by screen (app, Graph API Explorer, extend the token, `me/accounts`, debugger). They paste the Page ID and token on the Settings tab under Facebook Pages and press Test connection. Never ask for the token. Publer: the Publishing settings on the Settings tab (PUBLISHING.md).
- Map images ([SETUP.md](SETUP.md) step 6): a Mapbox public token (`MAPBOX_TOKEN`) and `IMAGE_KEY` on the image Worker, the same `IMAGE_KEY` on the main Worker, the `IMAGE_WORKER` service binding, the Image Worker address on the Settings tab, then `IMAGE_REQUIRE_SIG=on` on the image Worker.
- Notices: Discord webhooks and Pushover keys on the Settings tab.
- Check: `/review/setup` shows Facebook connected (each Page answering with its name) and map images bound.

### Phase 7: The agent and the bot's settings
Set up the scheduled agent on the owner's AI platform ([RUNTIMES.md](RUNTIMES.md)):
- Connector URL: `https://<review domain>/mcp/<MCP_SECRET>` (or the `workers.dev` address if their Access application covers the whole hostname). The owner enters it in the platform; it contains the secret. Name it after the instance, and attach only it: an owner with two instances has two connectors with the same tool names.
- Model: Sonnet-class for the main task (an unset model may default to a costlier one).
- Repository: the owner's instance repo, read access.
- Prompt: the one in [SETUP.md](SETUP.md) step 7, with their page name.
- Trigger: a webhook, whose URL and token go on the Settings tab under Wakes; or a schedule every few minutes if the platform has no webhook.
- Bot rules and Categories on the Settings tab: go through them with the owner (defaults are conservative; sensitive kinds stay skip unless the owner turns one on, and if they do, repeat the responsibility note once).
- Check: fire one run by hand. Its run log should say it read `CORE.md`, the profile rules and `local/`, and end with `runlog_write`. The review page's Run logs tab shows it.

### Phase 8: First day
- Leave Auto-posts off on the Settings tab. Have the owner review a day of drafts.
- Each wrong post is a fix in `local/`: a misheard place name goes in `places.md`, an unknown unit in `units.md`, a road the map lacks in `local/roads/manual/`. Or use the review page's "teach the bot" box. Never edit the profile rules for a local quirk.
- When drafts look right, the owner turns Auto-posts on (with the delay, caps and optional auto-post counties) and sets the chosen categories to `auto`. Setting a category to `dry` first runs a trial: everything stays a draft, and each run log lists `WOULD AUTO-POST:` lines to compare against what the owner would have approved.

### When you're done
Summarize for the owner: what is set up, which settings are still off, where to change things (the Settings tab for settings, counties, Pages and categories; `local/` for rules and reference files), and how to update (`git fetch upstream; git merge upstream/main`, see [UPDATING.md](UPDATING.md)).
