"""Acquire persistent admission before starting legacy processing."""
import json
import os
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def request_admission(payload):
    url = urlsplit(os.environ["TLR_MCP_URL"])
    secret = os.environ["TLR_MCP_SECRET"]
    if url.scheme != "https" or not url.hostname or url.username or url.password or len(secret) < 32:
        raise ValueError("Invalid coordination configuration")
    endpoint = "https://" + url.netloc + "/mode-coordination/runner"
    request = Request(endpoint, data=json.dumps(payload).encode(), headers={
        "Authorization": "Bearer " + secret, "Content-Type": "application/json"
    }, method="POST")
    with build_opener(NoRedirect()).open(request, timeout=15) as response:
        return json.loads(response.read(4096))

def coordinated_main(work):
    if os.getenv("BC_MODE_COORDINATION_ENABLED") != "on":
        return work()
    try:
        run_id = os.environ["GITHUB_RUN_ID"]
        attempt = int(os.environ["GITHUB_RUN_ATTEMPT"])
        lease = request_admission({"op":"admit","run_id":run_id,"attempt":attempt})["lease"]
        if lease["admission_id"] != f"github:{run_id}:{attempt}" or lease["mode"] != "legacy" or type(lease["generation"]) is not int:
            raise ValueError("Invalid admission")
    except Exception:
        print("Runner admission unavailable; no processing started.")
        return 4
    # Exceptions, cancellation and non-successful work retain the admission
    # until an owner can reconcile potentially outstanding provider requests.
    result = work()
    if result != 0:
        print("Runner admission retained for reconciliation.")
        return result
    try:
        if request_admission({"op":"release","lease":lease}).get("ok") is not True:
            raise ValueError("Release not confirmed")
    except Exception:
        print("Runner release unconfirmed; reconciliation required.")
        return 4
    return result
