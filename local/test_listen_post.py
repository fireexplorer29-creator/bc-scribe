import unittest
from unittest.mock import Mock
from listen_post import prepare_post
from listen_links import FOOTER, format_post
from listen_evidence import DispatchEvidence


class RunnerPostTests(unittest.TestCase):
    def setUp(self):
        self.body = "Incident\n\n" + FOOTER
        self.evidence = DispatchEvidence()
        self.evidence.observe("get_work", {"new_alerts": [{"id": 10, "text": "Alvin Fire [1/789]"}]})
        self.client = Mock()
        self.client.refs.return_value = {(1, 789)}
        self.old = {5: {"version": 2, "incident_id": 42, "text": format_post(self.body, {(1, 789)})}}

    def test_create(self):
        args = {"incident_id": 42, "text": self.body, "dispatch_alert_ids": [10, 99]}
        prepare_post("post_create", args, True, self.evidence, self.client, {})
        self.client.refs.assert_called_once_with(42, [10])
        self.assertNotIn("dispatch_alert_ids", args)
        self.assertEqual(args["text"], format_post(self.body, {(1, 789)}))

    def test_disabled(self):
        args = {"incident_id": 42, "text": self.body, "dispatch_alert_ids": [10]}
        prepare_post("post_create", args, False, self.evidence, self.client, {})
        self.client.refs.assert_not_called()
        self.assertEqual(args, {"incident_id": 42, "text": self.body})

    def test_update(self):
        self.client.refs.return_value = {(1, 789), (1, 1512)}
        args = {"id": 5, "version": 2, "text": self.body}
        prepare_post("post_update", args, True, self.evidence, self.client, self.old)
        self.client.refs.assert_called_once_with(42, [])
        self.assertEqual(args["text"], format_post(self.body, {(1, 789), (1, 1512)}))

    def test_outage(self):
        self.client.refs.side_effect = OSError("offline")
        args = {"id": 5, "version": 2, "text": self.body}
        prepare_post("post_update", args, True, self.evidence, self.client, self.old)
        self.assertEqual(args["text"], self.old[5]["text"])

    def test_stale_or_owner_edited(self):
        for version, edited in [(1, False), (2, True)]:
            self.old[5]["owner_edited"] = edited
            args = {"id": 5, "version": version, "text": self.body}
            prepare_post("post_update", args, True, self.evidence, self.client, self.old)
            self.assertEqual(args["text"], self.body)
        self.client.refs.assert_not_called()

    def test_other_tool_unchanged(self):
        args = {"id": 42}
        prepare_post("incident_end", args, True, self.evidence, self.client, self.old)
        self.assertEqual(args, {"id": 42})
        self.client.refs.assert_not_called()
