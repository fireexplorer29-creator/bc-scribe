"""Runner-only budget transport. Never expose the secret to model tools."""
import json
import uuid
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class BudgetClient:
    def __init__(self, mcp_url, secret):
        url = urlsplit(mcp_url)
        if (url.scheme != "https" or not url.hostname or url.path != "/mcp"
                or url.username or url.password or url.query or url.fragment):
            raise ValueError("Invalid MCP URL")
        if len(secret) < 32:
            raise ValueError("Missing or invalid budget secret")
        self.base = url.scheme + "://" + url.netloc + "/budget/"
        self.secret = secret

    def _call(self, op, payload):
        req = Request(self.base + op, data=json.dumps(payload).encode(),
                      headers={"Authorization": "Bearer " + self.secret,
                               "Content-Type": "application/json", "User-Agent": "BC-Scribe/1.0"}, method="POST")
        with build_opener(NoRedirect()).open(req, timeout=20) as response:
            raw = response.read(16385)
        if len(raw) > 16384:
            raise ValueError("Oversized budget response")
        result = json.loads(raw)
        if not isinstance(result, dict) or result.get("error"):
            raise ValueError("Invalid budget response")
        return result

    def status(self):
        result = self._call("status", {})
        remaining = result.get("remaining_micros")
        if type(remaining) is not int or not 0 <= remaining <= 250000:
            raise ValueError("Invalid remaining budget")
        return result

    def reserve(self, amount):
        if type(amount) is not int or not 1 <= amount <= 250000:
            raise ValueError("Invalid reservation")
        key = uuid.uuid4().hex
        result = self._call("reserve", {"request_id": key, "reserved_micros": amount})
        if (result.get("reserved") is not True or result.get("request_id") != key
                or result.get("reserved_micros") != amount):
            raise ValueError("Reservation not confirmed")
        return key

    def settle(self, key, amount):
        if type(amount) is not int or amount < 0:
            raise ValueError("Invalid actual cost")
        result = self._call("settle", {"request_id": key, "actual_micros": amount})
        if (result.get("settled") is not True or result.get("request_id") != key
                or result.get("actual_micros") != amount):
            raise ValueError("Settlement not confirmed")
        return result
