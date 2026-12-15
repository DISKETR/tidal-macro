"""No RSS network access. Use the same fixtures as the JS and browser tests."""
import json
import unittest
import runpy
import shutil
import tempfile
from pathlib import Path

from feeds.refresh import classify


class HeadlineTests(unittest.TestCase):
    def test_ingestion(self):
        cases = json.loads(Path(__file__).with_name('headlines.json').read_text(encoding='utf8'))
        for title, topic, score in cases:
            with self.subTest(title=title):
                self.assertEqual(classify('crypto', title), (topic, score))

    def test_standalone_feed_copy(self):
        with tempfile.TemporaryDirectory() as root:
            script = Path(root) / 'feeds' / 'refresh.py'
            script.parent.mkdir()
            shutil.copyfile('feeds/refresh.py', script)
            standalone = runpy.run_path(str(script))
            self.assertNotEqual(standalone['classify']('crypto', 'Court appoints provisional liquidators')[0], 'oi')

    def test_original_feeds(self):
        self.assertEqual(classify('bls', 'Consumer Price Index'), ('cpi', 5))
        self.assertEqual(classify('speech', 'Financial stability'), ('speech', 3))
        self.assertEqual(classify('crypto', 'A company leverages new technology'), ('other', 2))
