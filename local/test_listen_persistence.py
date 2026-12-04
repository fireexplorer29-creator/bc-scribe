import unittest
from unittest.mock import patch
from listen_links import FOOTER, format_post, preserve_existing_section
from listen_evidence import DispatchEvidence
from listen_evidence_client import EvidenceClient
import json
import io


class PersistenceTests(unittest.TestCase):
    def test_cross_cycle_mutual_aid(self):
        first = DispatchEvidence()
        first.observe("get_work", {"new_alerts": [{"id": 10, "text": "Alvin Fire [1/789]"}]})
        second = DispatchEvidence()
        second.observe("get_work", {"new_alerts": [{"id": 11, "text": "Angleton Fire [1/1512]"}]})
        stored = first.resolve([10]) | second.resolve([11])
        post = format_post("Incident\n\n" + FOOTER, stored)
        self.assertIn("North End Public Safety", post)
        self.assertIn("Central Public Safety", post)
        self.assertTrue(post.endswith(FOOTER))

    def test_outage_preserves_section(self):
        old = format_post("Original\n\n" + FOOTER, {(1, 789)})
        new = preserve_existing_section("Updated\n\n" + FOOTER, old)
        self.assertEqual(new, format_post("Updated\n\n" + FOOTER, {(1, 789)}))

    def test_disabled_formatter(self):
        body = "Incident\n\n" + FOOTER
        self.assertEqual(format_post(body, {(1, 789)}, enabled=False), body)

    def test_client_reads_persisted_refs(self):
        client = EvidenceClient("https://example.org/mcp", "test-secret")
        with patch("listen_evidence_client.build_opener") as opener:
            opener.return_value.open.return_value = io.BytesIO(json.dumps({"refs": [[1, 789], [1, 1512]]}).encode())
            self.assertEqual(client.refs(42, []), {(1, 789), (1, 1512)})
            req = opener.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url, "https://example.org/listen-evidence/read")

    def test_client_rejects_invalid_refs(self):
        client = EvidenceClient("https://example.org/mcp", "test-secret")
        with patch("listen_evidence_client.build_opener") as opener:
            opener.return_value.open.return_value = io.BytesIO(b'{"refs":[[1,-1]]}')
            with self.assertRaises(ValueError):
                client.refs(42, [])


if __name__ == "__main__":
    unittest.main()
