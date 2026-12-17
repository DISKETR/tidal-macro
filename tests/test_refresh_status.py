"""The desktop collector depends on a failed refresh returning a failure status."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from feeds import refresh


class RefreshStatus(unittest.TestCase):
    def test_single_run_does_not_hide_report_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ('feeds', 'scripts', 'store'):
                (root / name).mkdir()
            (root / 'scripts/report.mjs').touch()
            (root / 'store/market.json').touch()
            with patch.object(refresh, 'BASE', root / 'feeds'), \
                    patch.object(refresh, 'OUT', root / 'store'), \
                    patch.object(sys, 'argv', ['refresh.py', '--news-only']), \
                    patch.object(refresh, 'news'), patch.object(refresh.traceback, 'print_exc'), \
                    patch.object(refresh.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'node')) as run:
                with self.assertRaises(SystemExit) as error:
                    refresh.main()
                self.assertEqual(error.exception.code, 1)
                self.assertTrue(run.call_args.kwargs['check'])
                self.assertFalse(any(x.startswith('--env-file') for x in run.call_args.args[0]))
