import unittest
from ai_preflight import needs_ai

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

if __name__ == "__main__":
    unittest.main()
