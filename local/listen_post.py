from listen_links import format_post, preserve_existing_section


def prepare_post(mcp_name, parsed, listen_enabled, evidence, evidence_client, known_posts):
    if mcp_name in {"post_create", "post_update"}:
        ids = parsed.pop("dispatch_alert_ids", [])
        incident = parsed.get("incident_id") if mcp_name == "post_create" else None
        if mcp_name == "post_update":
            old = known_posts.get(parsed.get("id"), {})
            if old.get("version") == parsed.get("version") and not old.get("owner_edited"):
                incident = old.get("incident_id")
        if listen_enabled and type(incident) is int and incident > 0 and isinstance(parsed.get("text"), str):
            try:
                verified_ids = [i for i in ids if type(i) is int and evidence.resolve([i])] if isinstance(ids, list) and len(ids) <= 100 else []
                refs = evidence_client.refs(incident, verified_ids)
                parsed["text"] = format_post(parsed["text"], refs)
            except Exception as exc:
                print(f"Listening link lookup skipped: {type(exc).__name__}")
                if mcp_name == "post_update":
                    try:
                        parsed["text"] = preserve_existing_section(parsed["text"], old.get("text"))
                    except Exception:
                        pass
