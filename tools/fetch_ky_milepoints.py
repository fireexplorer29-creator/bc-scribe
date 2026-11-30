"""
Kentucky state-road mile points for TLR Scribe map images (Kentucky only).

Downloads the Kentucky Transportation Cabinet's "State Road Milepoints in Kentucky" layer (public domain, CC0:
https://www.arcgis.com/home/item.html?id=50423b59c5d6400299d3789f5489939d) for every Kentucky county in
local/counties.txt, plus any extra counties named on the command line, and writes one file per county:

  local/roads/mp/<county>-ky.txt
    # header
    KY 3 MM 5 = 38.12345,-82.12345
    US 23 MM 12 = ...
    I 64 MM 181 = ...

Every interstate, US and KY route the state maintains, at each whole mile. KY and US route miles restart at each
county line; interstate miles run statewide. KYTC notes that milepoints are measured along the road and are not
the exact spot of the posted sign (usually within a few hundred feet).

Uses only the Python standard library. Run from the repository root (Windows PowerShell):
  py tools\\fetch_ky_milepoints.py              (all KY counties in local/counties.txt)
  py tools\\fetch_ky_milepoints.py Rowan:21205  (also a county outside the list: Name:FIPS)
"""
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

URL = "https://services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/State_Road_Milepoints/FeatureServer/1/query"


def kytc_number(fips):
    # KYTC numbers counties alphabetically 1-120; Kentucky FIPS county codes are the odd numbers 001-239 in the
    # same order, so the KYTC number is (county code + 1) / 2 (Boyd 21019 -> 10).
    code = int(str(fips)[-3:])
    return (code + 1) // 2


def route_name(rt):
    # "KY-3294" -> "KY 3294", "US-23" -> "US 23", "I-64" -> "I 64", "US-23X" -> "US 23X"
    rt = str(rt or "").strip().upper().replace("-", " ")
    return " ".join(rt.split())


def fetch_county(num):
    rows, offset = [], 0
    while True:
        q = {"where": f"CO_NUMBER={num}", "outFields": "RTNAME,MILEPOINT,MP_LABEL,RT_UNIQUE", "outSR": "4326",
             "orderByFields": "OBJECTID", "resultOffset": str(offset), "resultRecordCount": "2000", "f": "json"}
        req = urllib.request.Request(URL + "?" + urllib.parse.urlencode(q), headers={"User-Agent": "tlr-scribe-roads"})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    data = json.loads(r.read().decode("utf-8"))
                break
            except Exception as e:  # network hiccup: retry with backoff
                if attempt == 3:
                    raise
                print(f"  retry ({e})")
                time.sleep(2 ** attempt * 2)
        if "error" in data:
            raise RuntimeError(data["error"])
        feats = data.get("features") or []
        rows += feats
        if not data.get("exceededTransferLimit") or not feats:
            return rows
        offset += len(feats)


def near(a, b, km=0.3):
    (la1, lo1), (la2, lo2) = [tuple(map(float, x.split(","))) for x in (a, b)]
    return ((la1 - la2) * 111.0) ** 2 + ((lo1 - lo2) * 87.0) ** 2 <= km * km


def lines_for(feats):
    pts = {}
    for f in feats:
        a, g = f.get("attributes") or {}, f.get("geometry") or {}
        if g.get("x") is None or g.get("y") is None or a.get("MILEPOINT") is None:
            continue
        name = route_name(a.get("RTNAME"))
        if not name:
            continue
        mile = int(round(float(a["MILEPOINT"])))
        # A route can appear twice at one mile. The two sides of a divided highway (points a few dozen metres
        # apart) are one place: keep the first. A genuinely separate section of the same route number is kept
        # as "<route> MM <n> (2)" so neither is lost.
        key = f"{name} MM {mile}"
        val = f"{g['y']:.5f},{g['x']:.5f}"
        if key in pts and near(pts[key], val):
            continue
        if key in pts and pts[key] != val:
            k2 = key + " (2)"
            if k2 not in pts:
                pts[k2] = val
            continue
        pts.setdefault(key, val)

    def sort_key(k):
        r, rest = k.split(" MM ")
        kind, num = (r.split(" ", 1) + [""])[:2]
        order = {"I": 0, "US": 1, "KY": 2}.get(kind, 3)
        n = "".join(ch for ch in num if ch.isdigit())
        m = rest.split(" ")[0]
        return (order, int(n or 0), num, int(m), rest)

    return [f"{k} = {pts[k]}" for k in sorted(pts, key=sort_key)]


def load_counties(extra):
    out = []
    p = Path("local/counties.txt")
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.split("#", 1)[0].strip()
            parts = [x.strip() for x in line.split(":")]
            if len(parts) == 3 and parts[1].upper() == "KY":
                out.append((parts[0], parts[2]))
    for x in extra:
        name, fips = x.split(":")[0], x.split(":")[-1]
        if not fips.startswith("21") or len(fips) != 5:
            sys.exit(f"{x}: give Name:FIPS with a Kentucky FIPS code (21xxx), e.g. Rowan:21205")
        out.append((name, fips))
    return out


def main():
    counties = load_counties(sys.argv[1:])
    if not counties:
        sys.exit("No Kentucky counties found (local/counties.txt lines like Boyd:KY:21019).")
    outdir = Path("local/roads/mp")
    outdir.mkdir(parents=True, exist_ok=True)
    for name, fips in counties:
        num = kytc_number(fips)
        print(f"{name} County (KYTC {num})...")
        lines = lines_for(fetch_county(num))
        f = outdir / f"{name.lower().replace(' ', '')}-ky.txt"
        head = (f"# {name} County, KY: state road mile points (each whole mile), from the Kentucky Transportation Cabinet's\n"
                f"# State Road Milepoints layer (public domain, CC0), fetched {date.today().isoformat()} by tools/fetch_ky_milepoints.py.\n"
                f"# KY and US route miles restart at each county line; interstate miles run statewide. Measured along the road,\n"
                f"# not the exact sign location.\n")
        f.write_text(head + "\n".join(lines) + "\n", encoding="utf-8")
        print(f"  {len(lines)} points -> {f}")


if __name__ == "__main__":
    main()
