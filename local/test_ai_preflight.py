import unittest
from ai_preflight import needs_ai, maintenance_needed
from unittest.mock import patch

def empty():
    return dict(new_alerts=[], new_context=[], open_incidents=[],
                corrections=[], more_waiting=False, weather=None,
                storm_tracker=None)

class PreflightTests(unittest.TestCase):
    def test_empty(self):
        self.assertFalse(needs_ai(empty()))

    def test_eligible_work(self):
        for key, value in [
            ("new_alerts", [{"id": 1}]),
            ("new_context", [{"id": 2}]),
            ("open_incidents", [{"id": 3}]),
            ("corrections", [{"id": 4}]),
            ("more_waiting", True),
            ("weather", {"text": "warning"}),
            ("storm_tracker", {"text": "active"}),
        ]:
            with self.subTest(key=key):
                self.assertTrue(needs_ai(dict(empty(), **{key: value})))

    def test_missing_fields(self):
        for key in empty():
            with self.subTest(key=key):
                work = empty()
                del work[key]
                with self.assertRaises(ValueError):
                    needs_ai(work)

    def test_invalid_fields(self):
        for key, value in [
            ("new_alerts", "invalid"),
            ("new_context", None),
            ("open_incidents", {}),
            ("corrections", False),
            ("more_waiting", "false"),
            ("weather", []),
            ("storm_tracker", 1),
        ]:
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    needs_ai(dict(empty(), **{key: value}))

class MaintenanceTests(unittest.TestCase):
    @patch("ai_preflight._read_tool")
    def test_corrections_only(self, read):
        read.return_value = {"posts": []}
        work = dict(empty(), corrections=[{"id": 1}])
        self.assertFalse(maintenance_needed("url", "secret", work, optimize=True))
        self.assertTrue(maintenance_needed("url", "secret", work))
        read.assert_called_once_with("url", "secret", "post_list")

    @patch("ai_preflight._read_tool")
    def test_existing_posts(self, read):
        read.return_value = {"posts": [{"id": 1}]}
        self.assertTrue(maintenance_needed("url", "secret", empty(), optimize=True))

    @patch("ai_preflight._read_tool")
    def test_new_work(self, read):
        self.assertTrue(maintenance_needed("url", "secret", dict(empty(), new_alerts=[{"id": 1}]), optimize=True))
        read.assert_not_called()

    @patch("ai_preflight._read_tool")
    def test_invalid_post_list(self, read):
        read.return_value = {}
        with self.assertRaises(ValueError):
            maintenance_needed("url", "secret", empty(), optimize=True)

if __name__ == "__main__":
    unittest.main()
