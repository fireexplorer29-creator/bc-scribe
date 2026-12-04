"""Select public listening feeds from confirmed incident dispatch references."""
import csv
import re
from itertools import combinations
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
HEADING = "🎧 LISTEN LIVE"
FOOTER = ("Information is from live scanner transcriptions and may not be complete or accurate.\n"
          "🎧 Listen to live scanner traffic and receive alerts ➜ https://radio.bc-scanner.org")


def select_feeds(dispatch_refs, path=None):
    refs = {(str(system), str(tg)) for system, tg in dispatch_refs}
    feeds = {}
    with open(path or ROOT / "listen_links.csv", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["enabled"].lower() != "true":
                continue
            url = row["url"]
            u = urlsplit(url)
            if u.scheme != "https" or u.netloc != "radio.bc-scanner.org" or not u.path.startswith("/l/") or u.query or u.fragment:
                raise ValueError("Invalid public feed URL")
            key = int(row["feed_id"])
            feed = feeds.setdefault(key, {"name": row["feed_name"], "url": url, "refs": set(), "scope": row["feed_scope"]})
            if (feed["name"], feed["url"]) != (row["feed_name"], url):
                raise ValueError("Inconsistent feed definition")
            feed["refs"].add((row["system_ref"], row["talkgroup_ref"]))
    candidates = sorted(k for k, f in feeds.items() if f["refs"] & refs)
    regional = [k for k in candidates if feeds[k]["scope"] == "regional"]
    regional_refs = set().union(*(feeds[k]["refs"] for k in regional))
    candidates = [k for k in candidates if k in regional or (feeds[k]["refs"] & (refs - regional_refs))]
    target = refs & set().union(*(feeds[k]["refs"] for k in candidates))
    if not target:
        return []
    for size in range(1, len(candidates) + 1):
        valid = [ks for ks in combinations(candidates, size)
                 if target <= set().union(*(feeds[k]["refs"] for k in ks))]
        if valid:
            chosen = min(valid, key=lambda ks: (sum(feeds[k]["scope"] != "regional" for k in ks), 6 in ks and 7 not in ks and ("1", "1532") in refs, ks))
            return list({feeds[k]["url"]: (feeds[k]["name"], feeds[k]["url"]) for k in chosen}.values())
    return []


def format_post(body, dispatch_refs, enabled=True, path=None):
    """Replace the generated section immediately before the exact standard footer."""
    if not body.endswith(FOOTER):
        return body
    prefix = body[:-len(FOOTER)].rstrip()
    marker = "\n\n" + HEADING + "\n"
    if marker in prefix:
        prefix = prefix.rsplit(marker, 1)[0].rstrip()
    feeds = select_feeds(dispatch_refs, path) if enabled else []
    section = "\n\n".join(name + "\n" + url for name, url in feeds)
    return prefix + ("\n\n" + HEADING + "\n\n" + section if section else "") + "\n\n" + FOOTER


def alert_dispatch_ref(alert):
    """Read the Worker-generated reference at the end of the alert headline."""
    if not isinstance(alert, dict) or not isinstance(alert.get("text"), str):
        return None
    headline = alert["text"].split("\n", 1)[0].rstrip()
    match = re.search(r"\[([1-9][0-9]*)/([1-9][0-9]*)\]$", headline)
    return tuple(map(int, match.groups())) if match else None


def preserve_existing_section(body, previous):
    """Keep an existing section on lookup failure, without guessing new links."""
    if not isinstance(previous, str) or not previous.endswith(FOOTER) or not body.endswith(FOOTER):
        return body
    marker = "\n\n" + HEADING + "\n"
    old_prefix = previous[:-len(FOOTER)].rstrip()
    if marker not in old_prefix:
        return body
    section = old_prefix.rsplit(marker, 1)[1].strip()
    if not section:
        return body
    # Only preserve well-formed public listening URLs and their labels.
    for entry in section.split("\n\n"):
        lines = entry.splitlines()
        if len(lines) != 2 or not lines[0]:
            return body
        u = urlsplit(lines[1])
        if u.scheme != "https" or u.netloc != "radio.bc-scanner.org" or not u.path.startswith("/l/") or u.query or u.fragment:
            return body
    prefix = body[:-len(FOOTER)].rstrip().rsplit(marker, 1)[0].rstrip()
    return prefix + marker + "\n" + section + "\n\n" + FOOTER
