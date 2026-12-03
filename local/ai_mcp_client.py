"""Direct JSON-RPC adapter for the stateless TLR Scribe Worker."""
import json
import uuid
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class MCPClient:
    def __init__(self, endpoint, secret, allowed_tools):
        url = urlsplit(endpoint)
        if (url.scheme != "https" or not url.hostname or url.path != "/mcp"
                or url.username or url.password or url.query or url.fragment):
            raise ValueError("Invalid MCP endpoint")
        if not secret:
            raise ValueError("Missing MCP secret")
        self.endpoint = endpoint
        self.secret = secret
        self.allowed = frozenset(allowed_tools)
        self.discovered = frozenset()

    def _rpc(self, method, params):
        key = uuid.uuid4().hex
        payload = json.dumps({"jsonrpc":"2.0","id":key,"method":method,"params":params}).encode()
        if len(payload) > 262144:
            raise ValueError("MCP request exceeds size limit")
        req = Request(self.endpoint, data=payload,
                      headers={"Authorization":"Bearer "+self.secret,
                               "Content-Type":"application/json", "User-Agent": "BC-Scribe/1.0"}, method="POST")
        with build_opener(NoRedirect()).open(req, timeout=30) as response:
            raw = response.read(524289)
        if len(raw) > 524288:
            raise ValueError("MCP response exceeds size limit")
        msg = json.loads(raw)
        if msg.get("id") != key or msg.get("jsonrpc") != "2.0" or "error" in msg:
            raise ValueError("MCP RPC failed")
        result = msg["result"]
        if not isinstance(result, dict) or result.get("isError"):
            raise ValueError("MCP operation failed")
        return result

    def discover(self):
        tools = self._rpc("tools/list", {})["tools"]
        selected = {}
        for tool in tools:
            name = tool["name"]
            if name not in self.allowed:
                continue
            if name in selected or not isinstance(tool["inputSchema"], dict):
                raise ValueError("Invalid MCP tool definition")
            selected[name] = {"type":"function", "name":"mcp_"+name,
                              "description":tool.get("description", ""),
                              "parameters":tool["inputSchema"], "strict":False}
        if set(selected) != self.allowed:
            raise ValueError("Required MCP tools missing")
        self.discovered = frozenset(selected)
        return list(selected.values())

    def call(self, name, arguments):
        if name not in self.allowed or name not in self.discovered:
            raise ValueError("MCP tool not permitted")
        if not isinstance(arguments, dict):
            raise ValueError("Invalid MCP arguments")
        result = self._rpc("tools/call", {"name":name,"arguments":arguments})
        content = result["content"]
        if len(content) != 1 or content[0].get("type") != "text":
            raise ValueError("Unexpected MCP content")
        return json.loads(content[0]["text"])
