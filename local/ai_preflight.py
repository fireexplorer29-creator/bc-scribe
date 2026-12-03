"""Read-only preflight; never contact OpenAI from this module."""
import json
from urllib.request import Request, urlopen
from urllib.parse import urlsplit

def get_work(endpoint, secret):
    return _read_tool(endpoint, secret, 'get_work')

def _read_tool(endpoint, secret, name):
    if name not in ('get_work', 'post_list'):
        raise ValueError('Unexpected preflight tool')
    url = urlsplit(endpoint)
    if url.scheme != "https" or not url.hostname or url.username or url.password or url.query or url.fragment or url.path != "/mcp":
        raise ValueError("Expected HTTPS MCP endpoint ending in /mcp")
    if not secret:
        raise ValueError("Missing MCP secret")
    payload = {"jsonrpc":"2.0","id":1,"method":"tools/call",
               "params":{"name":name,"arguments":{}}}
    # Reject redirects so authorization cannot be forwarded to another host.
    from urllib.request import build_opener, HTTPRedirectHandler
    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    req = Request(endpoint, data=json.dumps(payload).encode(),
                  headers={"Authorization":"Bearer "+secret,
                           "Content-Type":"application/json", "User-Agent": "BC-Scribe/1.0"}, method="POST")
    with build_opener(NoRedirect()).open(req, timeout=20) as response:
        raw = response.read(2_000_001)
    if len(raw) > 2_000_000:
        raise ValueError("Oversized preflight response")
    message = json.loads(raw)
    if message.get("id") != 1 or message.get("error"):
        raise ValueError("Preflight RPC failed")
    result = message["result"]
    if result.get("isError"):
        raise ValueError("Preflight tool failed")
    return json.loads(result["content"][0]["text"])

def needs_ai(work):
    """Skip only an explicitly empty snapshot; ambiguous data fails closed."""
    for key in ("new_alerts","new_context","open_incidents","corrections"):
        if not isinstance(work.get(key), list):
            raise ValueError("Invalid preflight field: "+key)
    if not isinstance(work.get("more_waiting"), bool):
        raise ValueError("Invalid preflight queue flag")
    for key in ("weather","storm_tracker"):
        if key not in work or (work[key] is not None and not isinstance(work[key],dict)):
            raise ValueError("Invalid preflight field: "+key)
    return bool(work["new_alerts"] or work["new_context"] or
                work["open_incidents"] or work["corrections"] or
                work["more_waiting"] or work["weather"] is not None or
                work["storm_tracker"] is not None)


def maintenance_needed(endpoint, secret, work, *, optimize=False):
    baseline = needs_ai(work)
    if not optimize:
        return baseline
    # Corrections are reference material, not independent work.
    if needs_ai(dict(work, corrections=[])):
        return True
    # Preserve upstream timeout and legacy cleanup checks for all visible posts.
    result = _read_tool(endpoint, secret, 'post_list')
    if not isinstance(result, dict) or not isinstance(result.get('posts'), list):
        raise ValueError('Invalid maintenance post list')
    return bool(result['posts'])
