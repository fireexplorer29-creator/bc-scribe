import unittest
from reference_batch import search_batch

class BatchTests(unittest.TestCase):
    def test_order_and_delegation(self):
        calls = []
        items = [{"kind": "channels", "query": "789"},
                 {"kind": "departments", "query": "Alvin"},
                 {"kind": "roads", "query": "Highway 6"}]
        def lookup(item):
            calls.append(item)
            return {"match_count": 0} if item["kind"] == "roads" else {"rows": [item]}
        result = search_batch({"lookups": items}, lookup)
        self.assertEqual(calls, items)
        self.assertEqual([x["query"] for x in result["results"]], ["789", "Alvin", "Highway 6"])
        self.assertEqual(result["results"][-1]["result"], {"match_count": 0})

    def test_rejects_entire_invalid_batch(self):
        valid = {"kind": "channels", "query": "789"}
        for items in ([], [valid]*9, [valid, {"kind": "arbitrary", "query": "secret"}],
                      [valid, {"kind": "roads", "query": "x"*257}],
                      [valid, {"kind": "roads", "query": 5}], [valid, None]):
            with self.subTest(items=items):
                result = search_batch({"lookups": items}, lambda _: self.fail("Invalid batch performed lookup"))
                self.assertIn("error", result)

    def test_eight_allowed(self):
        item = {"kind": "channels", "query": "789"}
        self.assertEqual(len(search_batch({"lookups": [item]*8}, lambda _: {})["results"]), 8)
