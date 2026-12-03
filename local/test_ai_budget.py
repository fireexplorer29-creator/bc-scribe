import sqlite3
from contextlib import closing
import tempfile
import unittest
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

SCHEMA = Path(__file__).with_name("ai-budget-schema.sql").read_text()
DAY = "2026-12-02"

class BudgetTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "budget.db"
        with closing(sqlite3.connect(self.path)) as db, db:
            db.executescript(SCHEMA)

    def reserve(self, key, amount, day=DAY):
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.execute("INSERT INTO ai_budget_requests(request_id,budget_day,reserved_micros) VALUES (?,?,?)", (key,day,amount))

    def settle(self, key, amount):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE ai_budget_requests SET actual_micros=? WHERE request_id=?", (amount,key))

    def test_concurrent(self):
        def attempt(i):
            try:
                self.reserve(str(i),100000)
                return True
            except sqlite3.IntegrityError:
                return False
        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(sum(pool.map(attempt,range(8))),2)

    def test_exact_limit(self):
        self.reserve("a",250000)
        with self.assertRaises(sqlite3.IntegrityError):
            self.reserve("b",1)

    def test_unused_funds(self):
        self.reserve("a",250000)
        self.settle("a",100000)
        self.reserve("b",150000)

    def test_duplicate_settlement(self):
        self.reserve("a",100000)
        self.settle("a",50000)
        with self.assertRaises(sqlite3.IntegrityError):
            self.settle("a",0)

    def test_new_day(self):
        self.reserve("a",250000)
        self.reserve("b",250000,"2026-12-03")

    def test_duplicate_id(self):
        self.reserve("a",1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.reserve("a",1)

    def test_unsettled_persists(self):
        self.reserve("a",200000)
        with self.assertRaises(sqlite3.IntegrityError):
            self.reserve("b",50001)

    def test_overrun_recorded(self):
        self.reserve("a",100000)
        self.settle("a",260000)
        with self.assertRaises(sqlite3.IntegrityError):
            self.reserve("b",1)

if __name__ == "__main__":
    unittest.main()
