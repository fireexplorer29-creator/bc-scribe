import unittest
from listen_evidence import DispatchEvidence


class DispatchEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.evidence = DispatchEvidence()

    def test_only_selected_alerts(self):
        self.evidence.observe("get_work", {
            "new_alerts": [{"id": 1, "text": "Dispatch [1/789]"},
                           {"id": 2, "text": "Dispatch [1/1552]"}],
            "new_context": [{"id": 3, "text": "Traffic [1/1512]"}]})
        self.assertEqual(self.evidence.resolve([1, 3, 999]), {(1, 789)})

    def test_recent_alerts_only(self):
        self.evidence.observe("recent_items", {"items": [
            {"id": 4, "kind": "alert", "text": "Dispatch [1/1512]"},
            {"id": 5, "kind": "context", "text": "Traffic [1/789]"}]})
        self.assertEqual(self.evidence.resolve(["4", 5]), {(1, 1512)})

    def test_conflicting_reference(self):
        for tg in (789, 1552):
            self.evidence.observe("get_work", {"new_alerts": [
                {"id": 1, "text": f"Dispatch [1/{tg}]"}]})
        self.assertEqual(self.evidence.resolve([1]), set())

    def test_invalid_reference_and_arguments(self):
        self.evidence.observe("get_work", {"new_alerts": [
            {"id": 1, "text": "Dispatch [?/789]"},
            {"id": 2, "text": "Dispatch\nTranscript [1/789]"}]})
        self.assertEqual(self.evidence.resolve([1, 2]), set())
        self.assertEqual(self.evidence.resolve("1"), set())
        self.assertEqual(self.evidence.resolve([True]), set())
        self.assertEqual(self.evidence.resolve([1] * 101), set())


if __name__ == "__main__":
    unittest.main()
