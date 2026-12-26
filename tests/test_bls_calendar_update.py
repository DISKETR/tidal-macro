"""Reviewed 2027 BLS releases, cache migration, and partial-source failures."""
import datetime as dt
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

spec = importlib.util.spec_from_file_location(
    'calendar_feed', Path(__file__).resolve().parents[1] / 'feeds/calendar_feed.py')
feed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(feed)

# Reference-month order in the four published BLS per-series schedules.
DATES = {
    'jobs': '01-08 02-05 03-05 04-02 05-07 06-04 07-02 08-06 09-03 10-08 11-05 12-03',
    'cpi': '01-13 02-11 03-10 04-13 05-12 06-10 07-14 08-11 09-14 10-14 11-10 12-10',
    'ppi': '01-14 02-12 03-12 04-14 05-13 06-11 07-15 08-10 09-10 10-15 11-12 12-15',
    'jolts': '01-05 02-02 03-09 03-30 05-04 06-02 06-29 08-03 08-31 10-05 11-02 12-01',
}
PARTIAL = """
<p>All times on calendar are Eastern Time.</p>
<tr><td>Tuesday, January 05, 2027</td><td>10:00 AM</td><td>Job Openings and Labor Turnover Survey for November 2026</td></tr>
<tr><td>Friday, January 08, 2027</td><td>08:30 AM</td><td>Employment Situation for December 2026</td></tr>
<tr><td>Wednesday, January 13, 2027</td><td>08:30 AM</td><td>Consumer Price Index for December 2026</td></tr>
<tr><td>Thursday, January 14, 2027</td><td>08:30 AM</td><td>Producer Price Index for December 2026</td></tr>
"""
REVIEW = dict(fallback='reviewed', reviewed='2026-12-26')


def legacy():
    rows = list(feed.reviewed_bls())[:13]
    status = dict(ok=False, count=13, error='Unavailable', url=feed.BLS.format(2027), **REVIEW)
    return dict(checked='2026-12-26T00:00:00+00:00', sources={'BLS':status}, items=rows)


class BlsUpdate(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name) / 'calendar.json'

    def refresh(self, data, *args, date='2026-12-26', response=None):
        class Clock(dt.datetime):
            @classmethod
            def now(cls, tz):
                return cls.fromisoformat(date + 'T16:00:00+00:00').astimezone(tz)

        def fetch(request, timeout):
            if request.full_url == feed.BLS.format(2027) and response is not None:
                return response
            raise TimeoutError

        self.file.write_text(json.dumps(data))
        with patch.object(feed, 'FILE', self.file), patch.object(feed.dt, 'datetime', Clock), \
                patch.object(sys, 'argv', ['calendar_feed.py', *args]), patch('builtins.print'), \
                patch.object(feed, 'urlopen', side_effect=fetch) as calls:
            feed.main()
            if args:
                calls.assert_not_called()
        return json.loads(self.file.read_text())

    def test_per_series_dates_reference_months_and_both_dst_transitions(self):
        rows = list(feed.reviewed_bls())
        self.assertEqual(len(rows), 48)
        for topic, dates in DATES.items():
            series = [r for r in rows if r['topic'] == topic]
            self.assertEqual([r['iso'][5:10] for r in series], dates.split())
            for i, row in enumerate(series):
                period = dt.date(2026, 11 if topic == 'jolts' else 12, 1)
                year, month = divmod(period.month - 1 + i, 12)
                self.assertIn(f'{period.year + year} 年 {month + 1} 月', row['title'])
                self.assertEqual(row['id'], f"auto-{topic}-{row['iso'][:10]}")
                day = row['iso'][5:10]
                summer = '03-14' <= day < '11-07'
                utc = dt.datetime.fromisoformat(row['iso'][:-1] + '+00:00')
                local = utc.astimezone(ZoneInfo('Asia/Shanghai')).strftime('%H:%M')
                clocks = ('23:00','22:00') if topic == 'jolts' else ('21:30','20:30')
                self.assertEqual(local, clocks[summer])
                self.assertFalse(set(row) & {'actual', 'result', 'forecast', 'delta'})

    def test_legacy_auto_and_explicit_upgrade_before_december_rollover(self):
        original = legacy()
        offline = self.refresh(original, '--bls-reviewed-only')
        self.assertEqual(offline['checked'], original['checked'])
        self.assertEqual(offline['sources']['BLS'], dict(original['sources']['BLS'], count=48))
        upgraded = self.refresh(original, date='2027-12-02')
        self.assertEqual(upgraded['items'], offline['items'])
        self.assertEqual(upgraded['items'][:13], original['items'])
        self.assertEqual(upgraded['sources']['BLS'], dict(offline['sources']['BLS'], error='TimeoutError'))
        self.assertEqual(self.refresh(upgraded, date='2027-12-02'), upgraded)

    def test_corrupt_reviewed_cache_is_not_relabelled_or_written(self):
        for change in (lambda d: d['items'].pop(),
                       lambda d: d['items'].append(d['items'][0]),
                       lambda d: d['items'][0].update(iso='2027-01-05T14:00Z'),
                       lambda d: d['items'][0].pop('fallback'),
                       lambda d: d['items'][0].update(score=4.0),
                       lambda d: d['items'][0].update(result='unexpected'),
                       lambda d: d['sources']['BLS'].update(count=48),
                       lambda d: d['sources']['BLS'].update(ok=True),
                       lambda d: d['sources']['BLS'].update(at=d['checked']),
                       lambda d: d['sources']['BLS'].pop('reviewed')):
            old = legacy()
            change(old)
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.refresh(old)
            self.assertEqual(json.loads(self.file.read_text()), old)

    def test_partial_annual_table_cannot_replace_reviewed_or_live_periods(self):
        (self.file.parent / 'bls.html').write_text(PARTIAL)
        old = self.refresh(legacy())
        for live in (False, True):
            if live:
                for r in old['items']:
                    for key in REVIEW:
                        r.pop(key)
                old['sources']['BLS'] = dict(ok=True, count=48, at=old['checked'], url=feed.BLS.format(2027))
            result = self.refresh(old, '--seed', str(self.file.parent))
            status = result['sources']['BLS']
            self.assertEqual(result['items'], old['items'])
            self.assertEqual(status, dict(old['sources']['BLS'], ok=False, error='ValueError'))

    def test_reject_mixed_zones_wrong_clock_weekend_and_duplicate_period(self):
        for text in (PARTIAL + 'All times on calendar are Pacific Time.',
                     PARTIAL.replace('08:30 AM','08:30 PM'),
                     PARTIAL.replace('10:00 AM','08:30 AM'),
                     PARTIAL.replace('Friday, January 08', 'Saturday, January 09')):
            with self.subTest(text=text), self.assertRaises(ValueError):
                feed.bls_calendar(text, 2027)
        cached = list(feed.reviewed_bls())
        with self.assertRaises(ValueError):
            feed.merge_bls([dict(cached[-1], iso='2028-01-03T13:30Z')], cached, 2028)

    def test_only_official_annual_paths_and_full_responses_reach_parser(self):
        official = feed.BLS.format(2027)
        for status, url, allowed in ((200, official, True),
                                     (200, official.removesuffix('home.htm'), True),
                                     (206, official, False),
                                     (200, feed.BLS.format(2028), False),
                                     (200, official.replace('www.', 'other.'), False),
                                     (200, official.replace('https:', 'http:'), False)):
            with self.subTest(status=status, url=url):
                response = MagicMock(status=status)
                response.__enter__.return_value = response
                response.geturl.return_value = url
                response.read.return_value = PARTIAL.encode()
                result = self.refresh(legacy(), response=response)
                self.assertEqual(response.read.called, allowed)
                self.assertEqual(result['items'], list(feed.reviewed_bls()))
                self.assertFalse(result['sources']['BLS']['ok'])

    def test_last_release_and_unavailable_new_year_keep_historical_provenance(self):
        old = self.refresh(dict(items=[], sources={}), date='2027-12-10')
        self.assertEqual(len(old['items']), 48)
        rolled = self.refresh(old, date='2027-12-16')
        self.assertEqual(rolled['items'], old['items'])
        self.assertEqual(rolled['sources']['BLS'], dict(ok=False, count=48, error='TimeoutError',
                                                       url=feed.BLS.format(2028)))
        self.assertEqual(self.refresh(rolled, date='2028-01-01')['items'], old['items'])
        expired = self.refresh(dict(items=[], sources={}), date='2027-12-16')
        self.assertFalse(expired['items'])
        self.assertNotIn('fallback', expired['sources']['BLS'])
