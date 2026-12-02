"""Budgeted request helper; not enabled for remote MCP requests."""
def guarded_request(client, budget, pricing, *, input_bound, output_limit, **kwargs):
    # Remote tools may add billable context beyond the initial input.
    # Until their total usage can be bounded, reject them.
    if any(t.get("type") != "function" for t in kwargs.get("tools", [])):
        raise ValueError("Unbounded remote or hosted tool usage")
    if type(input_bound) is not int or input_bound <= 0:
        raise ValueError("Invalid verified input bound")
    if type(output_limit) is not int or output_limit <= 0:
        raise ValueError("Invalid output limit")
    if kwargs.get("model") != "gpt-6-luna":
        raise ValueError("Unexpected model")
    reserved = pricing.cost(input_bound, output_limit)
    if reserved <= 0 or reserved > budget.status()["remaining_micros"]:
        raise RuntimeError("Insufficient daily budget")
    key = budget.reserve(reserved)
    # Exceptions leave the full reservation in place. Never retry automatically.
    response = client.with_options(max_retries=0, timeout=120).responses.create(
        max_output_tokens=output_limit, **kwargs)
    actual = pricing.actual(response.usage)
    budget.settle(key, actual)
    if actual > reserved:
        raise RuntimeError("Reservation exceeded; stop processing")
    return response
