// Optional Cloudflare-owned scheduling. No KV, no public trigger, no token in logs.
const ENDPOINT = "https://api.github.com/repos/fireexplorer29-creator/bc-scribe/actions/workflows/tlr-scribe.yml/dispatches";
const SLOT_MS = 5 * 60_000;
const OFFSET_MS = 2 * 60_000;
const MAX_LAG_MS = 2 * 60_000;

export async function dispatchGitHub(event, env, { now = Date.now(), fetcher = (...args) => globalThis.fetch(...args) } = {}) {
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
  // GitHub PATs are ASCII token strings, not a quoted value or a Bearer header.
  // Never log the supplied value, its length, or any substring.
  const credential = token.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(credential)) return skip("invalid token format");
  const slot = Math.floor(minute / SLOT_MS);
  // Persist the claim BEFORE sending. Fail closed on DB errors. Never retry an
  // ambiguous HTTP failure within the same slot: GitHub may already have queued it.
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS bc_github_dispatch (id INTEGER PRIMARY KEY CHECK(id=1), slot INTEGER NOT NULL)").run();
  const claim = await env.DB.prepare("INSERT INTO bc_github_dispatch(id,slot) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET slot=excluded.slot WHERE bc_github_dispatch.slot < excluded.slot RETURNING slot").bind(slot).all();
  if (!claim.results || claim.results.length !== 1) return skip("already claimed");
  let stage = "timeout setup";
  try {
    const signal = AbortSignal.timeout(10_000);
    stage = "request construction";
    // Construct explicitly to distinguish invalid request data from I/O.
    // Manual redirects expose the status without forwarding credentials.
    const request = new Request(ENDPOINT, {
      method: "POST",
      redirect: "manual",
      signal,
      headers: {
        Authorization: "Bearer " + credential,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "BC-Scribe-Worker"
      },
      body: JSON.stringify({ ref: "main", inputs: { trigger_source: "cloudflare" } })
    });
    stage = "fetch";
    const response = await fetcher(request);
    // Once an HTTP response exists, cleanup failure must not obscure its status.
    const status = response.status;
    try { if (response.body) await response.body.cancel(); } catch {}
    return { attempted: true, status };
  } catch (error) {
    // Fixed labels only: never log arbitrary exception text, URLs, headers,
    // response bodies or credentials. No retry after an ambiguous failure.
    const kind = classifyDispatchError(error);
    return { attempted: true, status: `network error (${stage}: ${kind}; not retried)` };
  }
}

function classifyDispatchError(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  // Only constant labels can leave this function. Never return message or stack.
  const patterns = [
    [/illegal invocation/i, "illegal invocation"],
    [/too many subrequests|subrequest limit|subrequests? (?:exceeded|limit)/i, "subrequest limit"],
    [/cannot perform i\/o|different request|outside (?:of )?(?:a |the )?request|no active request/i, "request context"],
    [/invalid (?:header|character)|header.*(?:invalid|not a valid|contains)|bytestring|byte string/i, "invalid header or encoding"],
    [/invalid url|failed to parse url/i, "invalid URL"],
    [/redirect/i, "redirect"],
    [/dns|name resolution|could not resolve/i, "DNS"],
    [/tls|ssl|certificate/i, "TLS"],
    [/connection (?:lost|reset|refused|closed)|socket/i, "connection"],
    [/network connection|network error|fetch failed|failed to fetch/i, "network transport"],
    [/timed? ?out|timeout/i, "timeout"],
    [/internal error/i, "internal runtime error"]
  ];
  for (const [pattern, label] of patterns) if (pattern.test(message)) return label;
  return ["TypeError", "TimeoutError", "AbortError", "Error"].includes(error?.name)
    ? error.name : "other";
}
