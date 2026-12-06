"""Bounded, read-only reference batches; no network or model calls."""
def search_batch(args, lookup):
    if not isinstance(args, dict) or set(args) != {"lookups"}:
        return {"error": "Expected lookups only."}
    items = args["lookups"]
    if not isinstance(items, list) or not 1 <= len(items) <= 8:
        return {"error": "Expected 1 to 8 lookups."}
    # Validate the entire batch before doing any work.
    for item in items:
        if (not isinstance(item, dict) or set(item) != {"kind", "query"}
                or item["kind"] not in ("channels", "departments", "roads")
                or not isinstance(item["query"], str)
                or not 1 <= len(item["query"]) <= 256):
            return {"error": "Invalid lookup."}
    return {"results": [
        {"kind": item["kind"], "query": item["query"], "result": lookup(item)}
        for item in items
    ]}
