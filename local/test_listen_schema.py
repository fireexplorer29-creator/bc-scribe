import sqlite3
import unittest
from pathlib import Path


class EvidenceSchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(Path(__file__).with_name("listen-evidence-schema.sql").read_text(encoding="utf-8"))

    def insert(self, incident=1, alert=10, system=1, tg=789):
        self.db.execute("INSERT INTO incident_dispatch_refs VALUES (?, ?, ?, ?, ?)",
                        (incident, alert, system, tg, 1000))

    def test_duplicate_rejected(self):
        self.insert()
        with self.assertRaises(sqlite3.IntegrityError):
            self.insert()

    def test_incident_isolation(self):
        self.insert()
        self.insert(incident=2, alert=11, tg=1552)
        rows = self.db.execute("SELECT talkgroup_ref FROM incident_dispatch_refs WHERE incident_id = ?", (1,)).fetchall()
        self.assertEqual(rows, [(789,)])

    def test_positive_references(self):
        for args in [(0, 10, 1, 789), (1, 0, 1, 789), (1, 10, 0, 789), (1, 10, 1, -1)]:
            with self.assertRaises(sqlite3.IntegrityError):
                self.insert(*args)

    def test_alert_expiry_does_not_remove_evidence(self):
        self.db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY)")
        self.db.execute("INSERT INTO items VALUES (10)")
        self.insert()
        self.db.execute("DELETE FROM items WHERE id = 10")
        self.assertEqual(self.db.execute("SELECT talkgroup_ref FROM incident_dispatch_refs").fetchall(), [(789,)])

    def test_schema_idempotent(self):
        self.insert()
        self.db.executescript(Path(__file__).with_name("listen-evidence-schema.sql").read_text(encoding="utf-8"))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM incident_dispatch_refs").fetchone(), (1,))


if __name__ == "__main__":
    unittest.main()
