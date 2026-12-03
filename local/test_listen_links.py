import unittest
from listen_links import select_feeds, format_post, FOOTER, HEADING, alert_dispatch_ref


class ListenLinksTests(unittest.TestCase):
    def test_alert_reference(self):
        self.assertEqual(alert_dispatch_ref({"text": "🚨 Angleton Fire [1/1512]\n📻 transcript [1/789]"}), (1,1512))
        for text in ["Alert [?/1512]", "Alert [1/?]", "Alert\n📻 [1/1512]", "Alert [1/0]"]:
            self.assertIsNone(alert_dispatch_ref({"text": text}))

    def test_single_dispatch(self):
        for tg, expected in [(1516,"Clute Public Safety"),(1534,"Lake Jackson Public Safety"),(1556,"Freeport Public Safety"),(789,"Alvin Public Safety"),(1512,"Angleton Public Safety"),(1545,"West End Fire/EMS"),(1526,"South End Fire/EMS"),(1532,"West End Fire/EMS")]:
            with self.subTest(tg=tg):
                self.assertEqual([name for name, _ in select_feeds([(1,tg)])], [expected])

    def test_shared_coverage(self):
        self.assertEqual([name for name, _ in select_feeds([(1,1544),(1,1516),(1,1534)])], ["South End Fire/EMS"])

    def test_multiple_feeds(self):
        self.assertEqual(len(select_feeds([(1,789),(1,1512)])), 2)

    def test_unmatched(self):
        self.assertEqual(select_feeds([(1,1530),(2,1512)]), [])

    def test_duplicate_dispatch(self):
        self.assertEqual(len(select_feeds([(1,1512),(1,1512)])), 1)

    def test_footer(self):
        original = "Example incident\n\n" + FOOTER
        updated = format_post(original, [(1,1526)])
        self.assertIn(HEADING, updated)
        self.assertIn("https://radio.bc-scanner.org/l/N8EWE2S83E", updated)
        self.assertTrue(updated.endswith(FOOTER))
        self.assertEqual(format_post(updated, [(1,1526)]), updated)
        self.assertEqual(format_post(updated, [], enabled=False), original)
        self.assertEqual(format_post(original, [(1,1530)]), original)

    def test_missing_footer(self):
        with self.assertRaises(ValueError):
            format_post("Example incident", [(1,1512)])


if __name__ == "__main__":
    unittest.main()
