"""Turn a saved train-symbol wiki page into a CSV the railroad profile can search.

Railfan wikis (RailroadfanWiki "CSX Train Symbols", "NS Train Symbols" and similar MediaWiki pages)
keep long tables of symbols. Save the page in your browser (Ctrl+S, "Webpage, HTML only"), then:

  py tools\\import_symbols.py --railroad CSX --page "C:\\Users\\me\\Downloads\\CSX Train Symbols.htm"
  py tools\\import_symbols.py --railroad NS  --page "C:\\Users\\me\\Downloads\\NS Train Symbols.htm"

Each writes local/symbols/<railroad>.csv with the columns
  railroad,symbol,series,origin,destination,frequency,notes,abolished
(one row per symbol; "abolished" is yes for struck-through rows) and prints the page's own notes on
how symbols are built, to copy into local/symbols.md. Read-only on the page; no network access.

The output is for your own instance: the wiki's content belongs to its authors, so keep the CSV in
your private instance repo (local/), not in tlr-scribe.
"""
import csv
import html
import re
import sys
from pathlib import Path


def arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


def text(x):
    x = re.sub(r"<br\s*/?>", " ", x, flags=re.I)
    x = re.sub(r"<sup[^>]*>.*?</sup>", "", x, flags=re.S | re.I)  # footnote markers
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", x))).strip()


def main():
    railroad = arg("--railroad")
    page = arg("--page")
    if not railroad or not page:
        sys.exit(__doc__)
    src = Path(page).read_text(encoding="utf-8", errors="replace")
    start = src.find('id="mw-content-text"')
    body = src[start:] if start >= 0 else src
    end = body.find('id="catlinks"')
    if end < 0:
        end = body.find("printfooter")
    if end > 0:
        body = body[:end]

    rows, series, notes = [], "", []
    # Walk headings and tables in page order.
    for m in re.finditer(r"<h([2-4])[^>]*>(.*?)</h\1>|<table class=\"wikitable[^\"]*\"[^>]*>(.*?)</table>|<p>(.*?)</p>", body, re.S):
        if m.group(2) is not None:
            h = re.sub(r"\[\s*edit\s*\]", "", text(m.group(2))).strip()
            if h and h.lower() not in ("contents",):
                series = h
            continue
        if m.group(4) is not None:
            p = text(m.group(4))
            if p:
                notes.append(f"[{series}] {p}" if series else p)
            continue
        table = m.group(3)
        head = None
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table, re.S):
            cells_raw = re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", tr, re.S)
            cells = [text(c) for c in cells_raw]
            if not cells:
                continue
            if "<th" in tr and head is None:
                head = [c.lower() for c in cells]
                continue
            if head is None or not head or not head[0].startswith("symbol"):
                notes.append(f"[{series}] " + " | ".join(cells))  # guide tables (series meanings)
                continue
            get = lambda *names: next((cells[i] for i, h in enumerate(head) if i < len(cells) and any(n in h for n in names)), "")
            symbol = cells[0].split()[0] if cells[0] else ""
            if not symbol:
                continue
            struck = bool(re.search(r"<(s|del|strike)\b", cells_raw[0], re.I))
            rows.append({
                "railroad": railroad.upper(),
                "symbol": symbol.upper(),
                "series": series,
                "origin": get("origin", "based"),
                "destination": get("destination", "works as far", "to"),
                "frequency": get("frequency", "days"),
                "notes": get("notes"),
                "abolished": "yes" if struck else "",
            })

    out_dir = Path("local") / "symbols"
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{railroad.lower()}.csv"
    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["railroad", "symbol", "series", "origin", "destination", "frequency", "notes", "abolished"], lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"{out}: {len(rows)} symbols ({sum(1 for r in rows if r['abolished'])} abolished)")
    print("\nThe page's notes on how symbols are built (copy what helps into local/symbols.md):")
    for n in notes[:60]:
        print(" -", n[:300])


if __name__ == "__main__":
    main()
