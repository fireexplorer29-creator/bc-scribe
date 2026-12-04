import json
from urllib.parse import urlsplit
from urllib.request import Request, build_opener
from ai_mcp_client import NoRedirect


class EvidenceClient:
    def __init__(self, endpoint, secret):
        u = urlsplit(endpoint)
        if (u.scheme != "https" or not u.hostname or u.path != "/mcp"
                or u.username or u.password or u.query or u.fragment):
            raise ValueError("Invalid evidence endpoint")
        self.base = endpoint[:-4] + "/listen-evidence/"
        self.secret = secret

    def refs(self, incident_id, alert_ids):
        op = "save" if alert_ids else "read"
        body = json.dumps({"incident_id": incident_id, "alert_ids": alert_ids}).encode()
        req = Request(self.base + op, data=body, method="POST",
                      headers={"Authorization": "Bearer " + self.secret,
                               "Content-Type": "application/json",
                               "User-Agent": "BC-Scribe/1.0"})
        with build_opener(NoRedirect()).open(req, timeout=10) as response:
            raw = response.read(65537)
        if len(raw) > 65536:
            raise ValueError("Evidence response too large")
        refs = json.loads(raw)["refs"]
        if not isinstance(refs, list) or any(
            not isinstance(r, list) or len(r) != 2 or
            any(type(n) is not int or n <= 0 for n in r) for r in refs):
            raise ValueError("Invalid evidence response")
        return {tuple(r) for r in refs}
