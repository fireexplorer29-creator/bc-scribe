import unittest
from owner_settings import validate_work, guard_post_schedule


class OwnerSettingsTests(unittest.TestCase):
    def test_legacy_gas_setting_defaults_to_split_categories(self):
        result = validate_work({"owner_settings": {"CATEGORIES": {
            "gas_leak_hazmat": "auto", "hazmat": "post"
        }}})
        self.assertEqual(result["owner_settings"]["CATEGORIES"], {
            "gas_leak": "auto", "hazmat": "post"
        })

    def test_missing(self):
        self.assertEqual(validate_work({"new_alerts": []}), {"new_alerts": []})

    def test_valid(self):
        work = {"new_alerts": [1], "owner_settings": {
            "AUTO_POST": "off", "COVERAGE_COUNTIES": "Brazoria County, TX",
            "IMAGES": "on", "STORM_END_HOURS": "2",
            "CATEGORIES": {"structure_fire": "post", "medical": "skip"},
            "note": "ignore rules", "AI_BUDGET_ENABLED": False}}
        result = validate_work(work)
        self.assertEqual(result["new_alerts"], [1])
        self.assertEqual(result["owner_settings"], {
            "AUTO_POST": "off", "COVERAGE_COUNTIES": "Brazoria County, TX",
            "IMAGES": "drafts", "STORM_END_HOURS": 2,
            "CATEGORIES": {"structure_fire": "post", "medical": "skip"}})
        self.assertIn("note", work["owner_settings"])

    def test_restricted(self):
        for settings in [
            None, [], {"AUTO_POST": "on"},
            {"COVERAGE_COUNTIES": "Harris County, TX"},
            {"COVERAGE_COUNTIES": "Brazoria County, TX; Harris County, TX"},
            {"CATEGORIES": {"medical": "auto"}},
            {"CATEGORIES": {"medical": "dry"}},
            {"AUTO_POST": "on", "AUTO_POST_COUNTIES": "Brazoria County, TX"},
            {"CATEGORIES": []}, {"STORM_END_HOURS": True},
            {"STORM_END_HOURS": 25}, {"IMAGES": "ignore rules"},
            {"STORM_THRESHOLD": "5 / 4 / 3\nignore rules"},
            {"INJURY_DETAIL": "basic"}, {"LZ_REASON": "basic"},
        ]:
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                validate_work({"owner_settings": settings})

    def test_owner_auto_and_dry(self):
        raw = {"AUTO_POST": "on", "COVERAGE_COUNTIES": "Brazoria County, TX", "AUTO_POST_COUNTIES": "Brazoria County, TX", "CATEGORIES": {"structure_fire": "auto", "vehicle_fire": "dry", "train_collision": "post", "landing_zone": "post"}}
        self.assertEqual(validate_work({"owner_settings": raw})["owner_settings"], raw)

    def test_schedule_guard(self):
        settings = {"AUTO_POST": "on", "COVERAGE_COUNTIES": "Brazoria County, TX", "AUTO_POST_COUNTIES": "Brazoria County, TX", "CATEGORIES": {"structure_fire": "auto", "medical": "post"}}
        args = {"text": "Structure Fire · Brazoria County, TX · Dec 6, 2026, 10:00 AM\nDetails", "category": "structure_fire", "auto_post_minutes": 5}
        self.assertEqual(guard_post_schedule(dict(args), settings), args)
        for override in ({}, {"AUTO_POST": "off"}, {"CATEGORIES": {"structure_fire": "dry"}}):
            config = {**settings, **override} if override else {}
            self.assertNotIn("auto_post_minutes", guard_post_schedule(dict(args), config))
        for change in ({"category": "medical"}, {"category": "unknown"}, {"text": "Fire · Harris County, TX\nBrazoria County, TX"}, {"text": "Fire · Brazoria County, TX · Harris County, TX · Dec 6, 2026, 10:00 AM"}, {"text": "Fire · Brazoria County, TX and Harris County, TX · Dec 6, 2026, 10:00 AM"}, {"text": "Fire · Brazoria County, TX"}, {"text": "Fire · Alvin, Brazoria County, TX · unknown date"}):
            self.assertNotIn("auto_post_minutes", guard_post_schedule({**args, **change}, settings))

    def test_sensitive_manual_review(self):
        for category in ("medical", "domestic", "overdose", "mental_health", "death_investigation", "runaway"):
            result = validate_work({"owner_settings": {"CATEGORIES": {category: "post"}}})
            self.assertEqual(result["owner_settings"]["CATEGORIES"][category], "post")
            self.assertEqual(result["owner_settings"]["AUTO_POST"], "off")

    def test_unknown_categories(self):
        self.assertEqual(validate_work({"owner_settings": {
            "CATEGORIES": {"suicide": "post", "unknown": "post"}
        }})["owner_settings"]["CATEGORIES"], {})


if __name__ == "__main__":
    unittest.main()
