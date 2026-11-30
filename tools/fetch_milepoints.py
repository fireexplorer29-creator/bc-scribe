"""
State DOT mile points for TLR Scribe map images: Kentucky, West Virginia and Ohio.

For every KY, WV and OH county in local/counties.txt, plus any extra counties named on the command line, writes

  local/roads/mp/<county>-<st>.txt
    KY 3 MM 5 = 38.12345,-82.12345
    US 23 MM 12 = ...
    I 64 MM 181 = ...

Sources (public state DOT map services):
  KY  Kentucky Transportation Cabinet, State Road Milepoints (public domain, CC0): every state route, each whole
      mile, measured along the road. KY and US route miles restart at each county line; interstates run statewide.
  WV  WVDOT Mile Markers ("provided for general reference and not warranted"): the posted mile marker signs, read
      from the sign text (interstates, corridors and the other signed routes in the data).
  OH  ODOT County Milepost (ODOT Office of Technical Services): county miles, the way Ohio posts them (US 52 in
      Lawrence County runs about 0-21), for Interstate, US, State, County and Township routes. ODOT's State
      Milepost layer is statewide mileage (US 52 is 159-180 there) and does not match the posts.
Milepoints are not always the exact sign location (usually within a few hundred feet).

Uses only the Python standard library. Run from the repository root (Windows PowerShell):
  py tools\\fetch_milepoints.py                          (every KY, WV and OH county in local/counties.txt)
  py tools\\fetch_milepoints.py Rowan:KY:21205 Putnam:WV:54079   (also counties outside the list)
  py tools\\fetch_milepoints.py --states OH                     (only the Ohio counties)
"""
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

KY_URL = "https://services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/State_Road_Milepoints/FeatureServer/1/query"
WV_URL = "https://services2.arcgis.com/xLpB90lOmCXYDAWo/arcgis/rest/services/WVDOT_Mile_Markers/FeatureServer/0/query"
OH_URL = "https://tims.dot.state.oh.us/ags/rest/services/Roadway_Information/County_Milepost/MapServer/0/query"
SOURCES = {
    "KY": "the Kentucky Transportation Cabinet's State Road Milepoints layer (public domain, CC0)",
    "WV": "WVDOT's Mile Markers layer (posted signs; general reference, not warranted)",
    "OH": "ODOT's County Milepost layer (Office of Technical Services; county miles, as posted)",
}
# ODOT county codes that are not simply the first three letters of the name.
OH_CODES = {"ashland": "ASD", "ashtabula": "ATB", "champaign": "CHP", "harrison": "HAS", "monroe": "MOE",
            "montgomery": "MOT", "morgan": "MRG", "morrow": "MRW", "meigs": "MEG", "muskingum": "MUS"}


def county_number(fips):
    # KY and WV number counties alphabetically (1, 2, 3...); their FIPS county codes are the odd numbers in the
    # same order, so the number is (county code + 1) / 2 (Boyd KY 21019 -> 10, Fayette WV 54019 -> 10).
    return (int(str(fips)[-3:]) + 1) // 2


def get(url, q):
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(q), headers={"User-Agent": "tlr-scribe-roads"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                data = json.loads(r.read().decode("utf-8"))
            if "error" in data:
                raise RuntimeError(data["error"])
            return data
        except Exception as e:  # network hiccup: retry with backoff
            if attempt == 3:
                raise
            print(f"  retry ({e})")
            time.sleep(2 ** attempt * 2)


def query_all(url, where, fields, page=2000):
    rows, offset = [], 0
    while True:
        data = get(url, {"where": where, "outFields": fields, "outSR": "4326", "orderByFields": "OBJECTID",
                         "resultOffset": str(offset), "resultRecordCount": str(page), "f": "json"})
        feats = data.get("features") or []
        rows += feats
        if not data.get("exceededTransferLimit") or not feats:
            return rows
        offset += len(feats)


def xy(g):
    if not g:
        return None
    if "x" in g and g["x"] is not None:
        return g["y"], g["x"]
    if g.get("points"):  # multipoint: the first point
        x, y = g["points"][0][:2]
        return y, x
    return None


def num(s):
    s = str(s or "").lstrip("0")
    return s or "0"


def ky_points(name, fips):
    out = []
    for f in query_all(KY_URL, f"CO_NUMBER={county_number(fips)}", "RTNAME,MILEPOINT"):
        a, p = f.get("attributes") or {}, xy(f.get("geometry"))
        rt = " ".join(str(a.get("RTNAME") or "").upper().replace("-", " ").split())
        if p and rt and a.get("MILEPOINT") is not None:
            out.append((rt, int(round(float(a["MILEPOINT"]))), p))
    return out


WV_SYS = {"IS": "I", "I": "I", "US": "US", "WV": "WV", "SR": "WV"}


def wv_points(name, fips):
    out = []
    feats = query_all(WV_URL, f"COUNTY='{county_number(fips):02d}'", "SYS,ROUTE,SUBROUTE,MUTCDNAME,TEXT_")
    for f in feats:
        a, p = f.get("attributes") or {}, xy(f.get("geometry"))
        # Only mile marker signs ("MILE OR KM X"), not distance signs ("X MILE" = "1/2 MI" to an exit).
        if not p or not str(a.get("MUTCDNAME") or "").upper().startswith("MILE OR KM"):
            continue
        m = re.match(r"^\s*(\d+)(?:[ .](\d))?\s*$", str(a.get("TEXT_") or ""))
        if not m or (m.group(2) and m.group(2) != "0"):
            continue  # tenth-mile markers are skipped; whole miles only
        sys_, route, sub = str(a.get("SYS") or "").upper(), num(a.get("ROUTE")), num(a.get("SUBROUTE"))
        if sys_ in WV_SYS:
            rt = f"{WV_SYS[sys_]} {route}"
        elif sys_ == "CO":
            rt = f"County Road {route}" + (f"/{sub}" if sub != "0" else "")
        else:
            rt = f"{sys_} {route}".strip()
        out.append((rt, int(m.group(1)), p))
    return out


def oh_points(name, fips):
    code = OH_CODES.get(name.lower().replace(" ", ""), name.replace(" ", "")[:3].upper())
    out = []
    for f in query_all(OH_URL, f"COUNTY='{code}'", "ROUTE_CODE,RTE_NUMBER,MILEPOST", page=10000):
        a, p = f.get("attributes") or {}, xy(f.get("geometry"))
        kind = {"IR": "I", "US": "US", "SR": "SR", "CR": "County Road", "TR": "Township Road"}.get(str(a.get("ROUTE_CODE") or "").upper())
        if p and kind and a.get("MILEPOST") is not None:
            out.append((f"{kind} {num(a.get('RTE_NUMBER'))}", int(round(float(a["MILEPOST"]))), p))
    return out


FETCH = {"KY": ky_points, "WV": wv_points, "OH": oh_points}


def near(a, b, km=0.3):
    (la1, lo1), (la2, lo2) = [tuple(map(float, x.split(","))) for x in (a, b)]
    return ((la1 - la2) * 111.0) ** 2 + ((lo1 - lo2) * 87.0) ** 2 <= km * km


def lines_for(points):
    pts = {}
    for rt, mile, (lat, lon) in points:
        key, val = f"{rt} MM {mile}", f"{lat:.5f},{lon:.5f}"
        # The two sides of a divided highway (points a few dozen metres apart) are one place: keep the first.
        # A genuinely separate section of the same route number is kept as "<route> MM <n> (2)".
        if key in pts:
            if not near(pts[key], val) and key + " (2)" not in pts:
                pts[key + " (2)"] = val
            continue
        pts[key] = val

    def sort_key(k):
        r, rest = k.split(" MM ")
        kind, rnum = (r.split(" ", 1) + [""])[:2]
        order = {"I": 0, "US": 1}.get(kind, 2 if kind in ("KY", "WV", "SR") else 3)
        n = "".join(ch for ch in rnum.split("/")[0] if ch.isdigit())
        return (order, kind, int(n or 0), rnum, int(rest.split(" ")[0]), rest)

    return [f"{k} = {pts[k]}" for k in sorted(pts, key=sort_key)]


def load_counties(extra):
    out = []
    p = Path("local/counties.txt")
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            parts = [x.strip() for x in line.split("#", 1)[0].split(":")]
            if len(parts) == 3 and parts[1].upper() in FETCH:
                out.append((parts[0], parts[1].upper(), parts[2]))
    for x in extra:
        parts = x.split(":")
        if len(parts) != 3 or parts[1].upper() not in FETCH:
            sys.exit(f"{x}: give Name:ST:FIPS for a KY, WV or OH county, e.g. Rowan:KY:21205")
        out.append((parts[0], parts[1].upper(), parts[2]))
    return out


def main():
    args = sys.argv[1:]
    only = None
    if "--states" in args:  # e.g. --states OH  (only rebuild those states' files)
        i = args.index("--states")
        only = {x.strip().upper() for x in args[i + 1].split(",")}
        args = args[:i] + args[i + 2:]
    counties = [c for c in load_counties(args) if not only or c[1] in only]
    if not counties:
        sys.exit("No KY, WV or OH counties found (local/counties.txt lines like Boyd:KY:21019).")
    outdir = Path("local/roads/mp")
    outdir.mkdir(parents=True, exist_ok=True)
    for name, st, fips in counties:
        print(f"{name} County, {st}...")
        try:
            lines = lines_for(FETCH[st](name, fips))
        except Exception as e:
            print(f"  FAILED: {e}")
            continue
        if not lines:
            print("  no mile points found; nothing written")
            continue
        f = outdir / f"{name.lower().replace(' ', '')}-{st.lower()}.txt"
        head = (f"# {name} County, {st}: mile points (each whole mile) from {SOURCES[st]},\n"
                f"# fetched {date.today().isoformat()} by tools/fetch_milepoints.py. Not always the exact sign location.\n")
        f.write_text(head + "\n".join(lines) + "\n", encoding="utf-8")
        print(f"  {len(lines)} points -> {f}")


if __name__ == "__main__":
    main()
