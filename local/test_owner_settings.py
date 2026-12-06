import unittest
from owner_settings import validate_work


class OwnerSettingsTests(unittest.TestCase):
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
