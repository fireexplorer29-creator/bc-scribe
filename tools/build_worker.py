"""
Put the review page (worker/review.html) into the Worker (worker/worker.js) as REVIEW_HTML, and the built-in
county list (data/us-counties.csv, US Census Bureau 2020, public domain) as US_COUNTIES. Edit either file, run this, then deploy worker/worker.js.
  python tools/build_worker.py          (from the repository root)
"""
import csv
import json
from pathlib import Path

js_path = Path("worker/worker.js")
js = js_path.read_text(encoding="utf-8")


def inline(js, name, value):
    start = js.index(f"const {name} = ")
    end = js.index("\n", start)
    return js[:start] + f"const {name} = " + json.dumps(value, ensure_ascii=False, separators=(",", ":")) + ";" + js[end:]


html = Path("worker/review.html").read_text(encoding="utf-8")
# Counties: {"KY": "21|001 Adams County|003 Allen County|...", ...}  (state FIPS first, then county FIPS + name)
states = {}
with open("data/us-counties.csv", encoding="utf-8", newline="") as f:
    for row in csv.DictReader(line for line in f if not line.startswith("#")):
        st = states.setdefault(row["state"], [row["state_fips"]])
        st.append(f'{row["county_fips"]} {row["name"]}')
counties = {k: "|".join(v) for k, v in sorted(states.items())}

new = inline(inline(js, "REVIEW_HTML", html), "US_COUNTIES", counties)
if new != js:
    js_path.write_text(new, encoding="utf-8", newline="\n")
    print("worker/worker.js updated with worker/review.html and data/us-counties.csv")
else:
    print("already up to date")
