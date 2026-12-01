"""
Texas road-matching extension for TLR Scribe.

Reuses the upstream road matcher without modifying upstream files.
"""

import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import roadmatch

os.chdir(ROOT)

# Additional road suffixes used in Texas.
roadmatch.SUFFIX.update({
    "EXPRESSWAY": "EXPRESSWAY",
    "EXPY": "EXPRESSWAY",
    "FREEWAY": "FREEWAY",
    "FWY": "FREEWAY",
    "PARKWAY": "PARKWAY",
    "PKWY": "PARKWAY",
    "BOULEVARD": "BOULEVARD",
    "BLVD": "BOULEVARD",
    "HIGHWAY": "HIGHWAY",
    "HWY": "HIGHWAY",
    "TRAIL": "TRAIL",
    "TRL": "TRAIL",
    "TERRACE": "TERRACE",
    "TER": "TERRACE",
    "CROSSING": "CROSSING",
    "XING": "CROSSING",
    "TURNPIKE": "TURNPIKE",
    "TPKE": "TURNPIKE",
})

# Preserve the original upstream functions.
original_load = roadmatch.load
original_route_in = roadmatch.route_in

# Texas route terminology.
TEXAS_ROUTES = re.compile(
    r"\b("
    r"FARM[\s-]+TO[\s-]+MARKET(?: ROAD)?|"
    r"RANCH[\s-]+TO[\s-]+MARKET(?: ROAD)?|"
    r"STATE HIGHWAY|STATE ROUTE|STATE ROAD|"
    r"COUNTY ROAD|"
    r"US HIGHWAY|US ROUTE|"
    r"INTERSTATE|HIGHWAY|ROUTE|"
    r"FM|RM|SH|TX|CR|HWY|US|I"
    r")\s*[- ]?\s*(\d{1,4}[A-Z]?)\b",
    re.IGNORECASE,
)

active_county = ""


def texas_load(slug):
    global active_county

    active_county = slug
    roads, routes, cross = original_load(slug)

    if not slug.endswith("-tx"):
        return roads, routes, cross

    # Include verified numbered county roads.
    for name in cross:
        if re.fullmatch(r"COUNTY ROAD \d+[A-Z]?", name):
            routes.add(name)

    for name, _, _ in roads:
        if re.fullmatch(
            r"COUNTY ROAD \d+[A-Z]?", name.upper()
        ):
            routes.add(name.upper())

    # Exclude numbered routes from phonetic candidates.
    roads = [
        (name, core, suffix)
        for name, core, suffix in roads
        if not re.fullmatch(
            r"(?:FM|RM|TX|SH|CR|US|I|COUNTY ROAD)"
            r"\s*\d+[A-Z]?",
            name.upper(),
        )
    ]

    return roads, routes, cross


def texas_route_in(text, st_prefix, routes):
    if not active_county.endswith("-tx"):
        return original_route_in(text, st_prefix, routes)

    found = set()

    for match in TEXAS_ROUTES.finditer(text.upper()):
        word, number = match.groups()

        if word == "FM" or word.startswith("FARM"):
            candidates = [f"FM {number}"]

        elif word == "RM" or word.startswith("RANCH"):
            candidates = [f"RM {number}"]

        elif word in ("CR", "COUNTY ROAD"):
            candidates = [
                f"COUNTY ROAD {number}",
                f"CR {number}",
            ]

        elif word.startswith("US"):
            candidates = [f"US {number}"]

        elif word in ("I", "INTERSTATE"):
            candidates = [f"I {number}"]

        elif word in ("HIGHWAY", "HWY", "ROUTE"):
            candidates = [
                f"TX {number}",
                f"US {number}",
            ]

            # Do not guess when a route number is ambiguous.
            candidates = [
                c for c in candidates if c in routes
            ]

            if len(candidates) != 1:
                continue

        else:
            candidates = [f"TX {number}"]

        for candidate in candidates:
            if candidate in routes:
                found.add(candidate)
                break

    return found


# Apply extensions in memory only.
roadmatch.load = texas_load
roadmatch.route_in = texas_route_in


# Normalize spoken ordinal street names.
ORDINALS = {
    "FIRST": "1ST",
    "SECOND": "2ND",
    "THIRD": "3RD",
    "FOURTH": "4TH",
    "FIFTH": "5TH",
    "SIXTH": "6TH",
    "SEVENTH": "7TH",
    "EIGHTH": "8TH",
    "NINTH": "9TH",
    "TENTH": "10TH",
    "ELEVENTH": "11TH",
    "TWELFTH": "12TH",
    "THIRTEENTH": "13TH",
    "FOURTEENTH": "14TH",
    "FIFTEENTH": "15TH",
    "SIXTEENTH": "16TH",
    "SEVENTEENTH": "17TH",
    "EIGHTEENTH": "18TH",
    "NINETEENTH": "19TH",
    "TWENTIETH": "20TH",
    "TWENTY FIRST": "21ST",
    "TWENTY SECOND": "22ND",
    "TWENTY THIRD": "23RD",
    "TWENTY FOURTH": "24TH",
    "TWENTY FIFTH": "25TH",
    "TWENTY SIXTH": "26TH",
    "TWENTY SEVENTH": "27TH",
    "TWENTY EIGHTH": "28TH",
    "TWENTY NINTH": "29TH",
    "THIRTIETH": "30TH",
    "THIRTY FIRST": "31ST",
}

original_match = roadmatch.match


def normalize_ordinals(text):
    words = sorted(ORDINALS, key=len, reverse=True)

    alternatives = "|".join(
        re.escape(word).replace(r"\ ", r"[\s-]+")
        for word in words
    )

    suffixes = "|".join(
        re.escape(s) for s in roadmatch.SUFFIX
    )

    pattern = re.compile(
        r"\b(" + alternatives + r")"
        r"(?=\s+(?:" + suffixes + r")\b)",
        re.IGNORECASE,
    )

    def replace_ordinal(match):
        key = re.sub(
            r"[\s-]+", " ", match.group(1).upper()
        )
        return ORDINALS[key]

    return pattern.sub(replace_ordinal, text)


def texas_match(slug, text, top=3):
    if slug.endswith("-tx"):
        text = normalize_ordinals(text)

    return original_match(slug, text, top)


roadmatch.match = texas_match


if __name__ == "__main__":
    roadmatch.main()

