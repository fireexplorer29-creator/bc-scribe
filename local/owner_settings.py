"""Validate authenticated get_work configuration before model exposure."""
import re

ENUMS = {
    "SERIOUS_AUTO_POST": {"draft"},
    "STRUCTURE_FIRE_AUTO": {"confirmed", "dispatched"},
    "AUTO_POST_LOCATION": {"reference", "road"},
    "INJURY_DETAIL": {"condition"},
    "ROAD_BLOCK_POST": {"blocked", "extended"},
    "LZ_REASON": {"none"},
    "IMAGES": {"on", "off"},
    "STORM_MODE": {"on", "off"},
    "STORM_ROUNDUP": {"region", "county"},
}
BOUNDS = {"AUTO_POST_DELAY_MINUTES": (1, 120),
          "CRASH_AUTO_POST_DELAY_MINUTES": (1, 120),
          "STORM_END_HOURS": (1, 24)}
CATEGORIES = set("structure_fire vehicle_fire brush_fire outdoor_burn smoke_investigation gas_leak hazmat wires_trees_down transformer_arcing crash_injury crash_fire_ems crash_law_only rescue missing_search fight_disturbance burglary_breakin robbery shooting_stabbing weapons_complaint pursuit road_closure public_alert airport_alert train_collision landing_zone".split())
SENSITIVE = set("medical domestic overdose mental_health death_investigation runaway".split())


def validate_work(work):
    """Return a copy; unknown fields inside owner_settings are discarded."""
    if not isinstance(work, dict):
        raise ValueError("Invalid work response")
    if "owner_settings" not in work:
        return work
    raw = work["owner_settings"]
    if not isinstance(raw, dict):
        raise ValueError("Invalid owner settings")
    auto = raw.get("AUTO_POST", "off")
    if auto not in ("off", "on"):
        raise ValueError("Invalid automatic publishing switch")
    clean = {"AUTO_POST": auto}
    if "AUTO_POST_COUNTIES" in raw:
        if raw["AUTO_POST_COUNTIES"] != "Brazoria County, TX":
            raise ValueError("Automatic publishing outside approved county")
        clean["AUTO_POST_COUNTIES"] = "Brazoria County, TX"
    if auto == "on" and (raw.get("AUTO_POST_COUNTIES") != "Brazoria County, TX" or raw.get("COVERAGE_COUNTIES") != "Brazoria County, TX"):
        raise ValueError("Automatic publishing requires explicit Brazoria County coverage and county limit")
    if "COVERAGE_COUNTIES" in raw:
        if raw["COVERAGE_COUNTIES"] != "Brazoria County, TX":
            raise ValueError("Coverage outside approved county or unsupported format")
        clean["COVERAGE_COUNTIES"] = "Brazoria County, TX"
    for key, allowed in ENUMS.items():
        if key in raw:
            value = raw[key]
            if not isinstance(value, str) or value not in allowed:
                raise ValueError("Invalid or restricted setting: " + key)
            clean[key] = ("drafts" if value == "on" else "off") if key == "IMAGES" else value
    for key, (lo, hi) in BOUNDS.items():
        if key in raw:
            value = raw[key]
            if isinstance(value, str) and re.fullmatch(r"[0-9]{1,3}", value):
                value = int(value)
            if type(value) is not int or not lo <= value <= hi:
                raise ValueError("Invalid numeric setting: " + key)
            clean[key] = value
    if "STORM_THRESHOLD" in raw:
        value = raw["STORM_THRESHOLD"]
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,2} / [0-9]{1,2} / [0-9]{1,2}", value):
            raise ValueError("Invalid storm threshold")
        clean["STORM_THRESHOLD"] = value
    if "CATEGORIES" in raw:
        if not isinstance(raw["CATEGORIES"], dict):
            raise ValueError("Invalid categories")
        cats = {}
        for key, value in raw["CATEGORIES"].items():
            if key not in CATEGORIES | SENSITIVE and key != "gas_leak_hazmat":
                continue
            allowed = {"skip", "post"} if key in SENSITIVE else {"skip", "post", "auto", "dry"}
            if not isinstance(value, str) or value not in allowed:
                raise ValueError("Invalid or restricted category: " + key)
            cats[key] = value
        legacy_gas = cats.pop("gas_leak_hazmat", None)
        if legacy_gas is not None:
            for category in ("gas_leak", "hazmat"):
                cats.setdefault(category, legacy_gas)
        clean["CATEGORIES"] = cats
    return {**work, "owner_settings": clean}


def guard_post_schedule(args, settings):
    """Fail closed before forwarding a model-requested automatic schedule."""
    if "auto_post_minutes" not in args:
        return args
    category = args.get("category")
    header = str(args.get("text", "")).split("\n", 1)[0]
    parts = [part.strip() for part in header.split(" · ")]
    place = parts[-2] if len(parts) in (3, 4) else ""
    date = parts[-1] if len(parts) in (3, 4) else ""
    county_ok = (re.fullmatch(r"(?:[^,·]+, )?Brazoria County, TX", place, re.I)
                 and not re.search(r"\bcounty\b", place[:-len("Brazoria County, TX")], re.I)
                 and not any(re.search(r"\bcounty,\s*[A-Z]{2}\b", p, re.I) for p in parts[:-2])
                 and re.fullmatch(r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}, \d{1,2}:\d{2} (?:AM|PM)", date))
    allowed = (isinstance(category, str) and category in CATEGORIES
               and settings.get("AUTO_POST") == "on"
               and settings.get("COVERAGE_COUNTIES") == "Brazoria County, TX"
               and settings.get("AUTO_POST_COUNTIES") == "Brazoria County, TX"
               and settings.get("CATEGORIES", {}).get(category) == "auto"
               and county_ok)
    if not allowed:
        args.pop("auto_post_minutes", None)
    return args
