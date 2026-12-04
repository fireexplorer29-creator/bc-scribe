import unittest
from unittest.mock import Mock, patch
from ai_diagnostic import run

class DiagnosticTests(unittest.TestCase):
    def test_empty(self):
        with patch("ai_diagnostic.guarded_request") as request:
            run(Mock(), Mock(), Mock(), {"new_alerts":[]})
            request.assert_not_called()

    def test_cost_limit(self):
        pricing = Mock()
        pricing.cost.return_value = 10001
        with patch("ai_diagnostic.guarded_request") as request:
            with self.assertRaises(ValueError):
                run(Mock(), Mock(), pricing, {"new_alerts":[{"text":"Test fire"}]})
            request.assert_not_called()

    def test_single_request(self):
        pricing = Mock()
        pricing.cost.return_value = 2000
        pricing.actual.return_value = 100
        budget = Mock()
        with patch("ai_diagnostic.guarded_request") as request:
            request.return_value = Mock(status="completed", output_text="fire")
            run(Mock(), budget, pricing, {"new_alerts":[{"text":"Test fire"}]})
            request.assert_called_once()
            self.assertIs(request.call_args.args[1], budget)
            self.assertEqual(request.call_args.kwargs["tools"], [])
            self.assertEqual(request.call_args.kwargs["input_bound"], 4096)
            self.assertEqual(request.call_args.kwargs["output_limit"], 1024)
            self.assertFalse(request.call_args.kwargs["store"])

if __name__ == "__main__":
    unittest.main()
