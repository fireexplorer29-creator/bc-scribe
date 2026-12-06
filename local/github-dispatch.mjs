// Optional Cloudflare-owned scheduling. No KV, no public trigger, no token in logs.
const ENDPOINT = "https://api.github.com/repos/fireexplorer29-creator/bc-scribe/actions/workflows/tlr-scribe.yml/dispatches";
const SLOT_MS = 5 * 60_000;
const OFFSET_MS = 2 * 60_000;
const MAX_LAG_MS = 2 * 60_000;

export async function dispatchGitHub(event, env, { now = Date.now(), fetcher = fetch } = {}) {
  const skip = status => ({ attempted: false, status });
  if (env.BC_GITHUB_DISPATCH_ENABLED !== "on") return skip("disabled");
  const scheduled = event?.scheduledTime;
  if (event?.cron !== "* * * * *" || !Number.isSafeInteger(scheduled) ||
      scheduled < 0) return skip("invalid schedule");
  // ScheduledController.scheduledTime is in milliseconds. Cloudflare can
  // schedule within a minute (observed :33 seconds), not only at :00.
  const minute = Math.floor(scheduled / 60_000) * 60_000;
  if (minute % SLOT_MS !== OFFSET_MS) return skip("outside slot");
  if (!Number.isFinite(now) || now < scheduled || now - scheduled >= MAX_LAG_MS)
    return skip("stale or future schedule");
  const token = env.BC_GITHUB_DISPATCH_TOKEN;
  if (typeof token !== "string" || token.trim().length < 32 || !env.DB) return skip("not configured");
  const slot = Math.floor(minute / SLOT_MS);
  // Persist the claim BEFORE sending. Fail closed on DB errors. Never retry an
  // ambiguous HTTP failure within the same slot: GitHub may already have queued it.
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS bc_github_dispatch (id INTEGER PRIMARY KEY CHECK(id=1), slot INTEGER NOT NULL)").run();
  const claim = await env.DB.prepare("INSERT INTO bc_github_dispatch(id,slot) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET slot=excluded.slot WHERE bc_github_dispatch.slot < excluded.slot RETURNING slot").bind(slot).all();
  if (!claim.results || claim.results.length !== 1) return skip("already claimed");
  try {
    const response = await fetcher(ENDPOINT, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: "Bearer " + token.trim(),
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "BC-Scribe-Worker"
      },
      body: JSON.stringify({ ref: "main", inputs: { trigger_source: "cloudflare" } })
    });
    // Only status is logged; response contents and credentials are never logged.
    if (response.body) await response.body.cancel().catch(() => {});
    return { attempted: true, status: response.status };
  } catch {
    return { attempted: true, status: "network error (not retried)" };
  }
}
