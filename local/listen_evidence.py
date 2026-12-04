"""Collect dispatch references from actual MCP alert results, not model guesses."""
from listen_links import alert_dispatch_ref


class DispatchEvidence:
    def __init__(self):
        self.alerts = {}
        self.conflicts = set()

    def observe(self, tool, result):
        if not isinstance(result, dict):
            return
        if tool == "get_work":
            rows = result.get("new_alerts", [])
        elif tool == "recent_items":
            rows = result.get("items", [])
            if isinstance(rows, list):
                rows = [r for r in rows if isinstance(r, dict) and r.get("kind") == "alert"]
        else:
            return
        if not isinstance(rows, list):
            return
        for row in rows:
            if not isinstance(row, dict):
                continue
            key = row.get("id")
            if type(key) not in (str, int) or not str(key):
                continue
            key = str(key)
            ref = alert_dispatch_ref(row)
            if ref is None:
                continue
            if key in self.alerts and self.alerts[key] != ref:
                self.conflicts.add(key)
            self.alerts[key] = ref

    def resolve(self, ids):
        if not isinstance(ids, list) or len(ids) > 100:
            return set()
        if any(type(key) not in (str, int) for key in ids):
            return set()
        return {self.alerts[str(key)] for key in ids
                if str(key) in self.alerts and str(key) not in self.conflicts}
