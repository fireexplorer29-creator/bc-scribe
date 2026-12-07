import unittest
from unittest.mock import patch, Mock
from mode_runner_client import coordinated_main

class RunnerTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict("os.environ", {"BC_MODE_COORDINATION_ENABLED":"on","GITHUB_RUN_ID":"123","GITHUB_RUN_ATTEMPT":"1"})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.lease = {"admission_id":"github:123:1","generation":0,"mode":"legacy"}

    @patch("mode_runner_client.request_admission")
    def test_denied(self, request):
        request.side_effect = RuntimeError()
        work = Mock()
        self.assertEqual(coordinated_main(work),4)
        work.assert_not_called()

    @patch("mode_runner_client.request_admission")
    def test_success(self, request):
        request.side_effect = [{"lease":self.lease},{"ok":True}]
        self.assertEqual(coordinated_main(lambda:0),0)
        self.assertEqual(request.call_args.args[0],{"op":"release","lease":self.lease})

    @patch("mode_runner_client.request_admission")
    def test_failed_work_retains_lock(self, request):
        request.return_value = {"lease":self.lease}
        self.assertEqual(coordinated_main(lambda:3),3)
        self.assertEqual(request.call_count,1)

    @patch("mode_runner_client.request_admission")
    def test_release_unconfirmed(self, request):
        request.side_effect = [{"lease":self.lease},RuntimeError()]
        self.assertEqual(coordinated_main(lambda:0),4)

    @patch("mode_runner_client.request_admission")
    def test_disabled(self, request):
        with patch.dict("os.environ",{"BC_MODE_COORDINATION_ENABLED":"off"}):
            self.assertEqual(coordinated_main(lambda:0),0)
        request.assert_not_called()

if __name__ == "__main__":
    unittest.main()
