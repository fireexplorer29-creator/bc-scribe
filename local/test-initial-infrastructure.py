import pathlib
import tomllib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent

class InfrastructureTests(unittest.TestCase):
    def test_disabled_example(self):
        config = tomllib.loads((ROOT / "initial-infrastructure.toml.example").read_text())
        self.assertEqual(config["vars"], {
            "BC_PROCESSING_MODE": "legacy",
            "BC_INITIAL_RUNTIME_ENABLED": "off",
        })
        self.assertEqual(config["durable_objects"]["bindings"], [
            {"name": "BC_INITIAL_DISPATCH", "class_name": "InitialDispatchCall"}
        ])
        self.assertEqual(config["migrations"], [
            {"tag": "v1", "new_sqlite_classes": ["InitialDispatchCall"]}
        ])
        self.assertIn("InitialDispatchCall", (ROOT / "bc-worker.mjs").read_text())

if __name__ == "__main__":
    unittest.main()
