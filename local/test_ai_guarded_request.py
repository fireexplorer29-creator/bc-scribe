import unittest
from unittest.mock import Mock
from types import SimpleNamespace
from ai_guarded_request import guarded_request

class GuardTests(unittest.TestCase):
    def setUp(self):
        self.client = Mock()
        self.api = self.client.with_options.return_value.responses
        self.api.input_tokens.count.return_value = SimpleNamespace(input_tokens=100)
        self.api.create.return_value = SimpleNamespace(usage=SimpleNamespace(input_tokens=100,output_tokens=10))
        self.budget = Mock()
        self.budget.status.return_value = {"remaining_micros":250000}
        self.budget.reserve.return_value = "reservation"
        self.pricing = Mock()
        self.pricing.cost.return_value = 17024
        self.pricing.actual.return_value = 30

    def run_request(self, enabled=True):
        return guarded_request(self.client,self.budget if enabled else None,
            self.pricing if enabled else None,input_bound=64000,output_limit=2048,
            model="gpt-6-luna",input=[],tools=[])

    def test_enabled(self):
        self.run_request()
        self.api.input_tokens.count.assert_called_once_with(model="gpt-6-luna", input=[], tools=[], reasoning=None, parallel_tool_calls=False)
        self.budget.reserve.assert_called_once_with(17024)
        self.budget.settle.assert_called_once_with("reservation",30)

    def test_disabled(self):
        self.run_request(False)
        self.assertEqual(self.budget.mock_calls,[])
        self.assertEqual(self.pricing.mock_calls,[])
        self.api.create.assert_called_once()

    def test_input_limit(self):
        self.api.input_tokens.count.return_value.input_tokens=64001
        with self.assertRaises(ValueError):
            self.run_request()
        self.api.create.assert_not_called()

    def test_insufficient(self):
        self.budget.status.return_value={"remaining_micros":1}
        with self.assertRaises(RuntimeError):
            self.run_request()
        self.api.create.assert_not_called()

    def test_budget_exhausted_before_counting(self):
        self.budget.status.return_value={"remaining_micros":0}
        with self.assertRaises(RuntimeError):
            self.run_request()
        self.api.input_tokens.count.assert_not_called()
        self.api.create.assert_not_called()

    def test_reservation_failure(self):
        self.budget.reserve.side_effect=RuntimeError()
        with self.assertRaises(RuntimeError):
            self.run_request()
        self.api.create.assert_not_called()

    def test_generation_failure(self):
        self.api.create.side_effect=RuntimeError()
        with self.assertRaises(RuntimeError):
            self.run_request()
        self.budget.settle.assert_not_called()

    def test_settlement_failure(self):
        self.budget.settle.side_effect=RuntimeError()
        with self.assertRaises(RuntimeError):
            self.run_request()

    def test_overrun(self):
        self.pricing.actual.return_value=18000
        with self.assertRaises(RuntimeError):
            self.run_request()
        self.budget.settle.assert_called_once_with("reservation",18000)

if __name__=="__main__":
    unittest.main()
