"""No network: exercise the BLS annual list, cache and reviewed excerpt."""
import datetime as dt
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'calendar_feed', Path(__file__).resolve().parents[1] / 'feeds/calendar_feed.py')
feed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(feed)


def row(date, time, title):
    return f'<tr class="calendar"><th>{date}</th><td>{time}</td><td><a>{title}</a></td></tr>'


LIST = ('<table>' +
        row('Friday, January 01, 2027', '&nbsp;', "New Year’s Day") +
        row('Tuesday, January 05, 2027', '10:00 AM', 'Job Openings and Labor Turnover Survey for November 2026') +
        row('Friday, January 08, 2027', '08:30 AM', 'Employment Situation for December 2026') +
        row('Wednesday, January 13, 2027', '08:30&nbsp;AM', 'Consumer Price Index for December 2026') +
        row('Wednesday, January 13, 2027', '08:30 AM', 'Real Earnings for December 2026') +
        row('Thursday, January 14, 2027', '08:30 AM', 'Producer Price Index for December 2026') +
        row('Tuesday, March 30, 2027', '10:00 AM', 'Job Openings and Labor Turnover Survey for February 2027') +
        '</table><p>NOTE: All times on calendar are <strong>Eastern Time</strong>.</p>')


def annual_list():
    """Keep the small parser fixture but exercise cache replacement with the full year."""
    names = {v[0]: k for k, v in feed.BLS_TOPICS.items()}
    weekdays = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split()
    extra = []
    for day, clock, topic, month in feed.REVIEWED_BLS:
        if day in ('01-05', '01-08', '01-13', '01-14', '03-30'):
            continue
        date = dt.date.fromisoformat('2027-' + day)
        period = dt.date.fromisoformat(month + '-01')
        label = f'{weekdays[date.weekday()]}, {feed.MONTHS[date.month-1]} {date.day:02d}, 2027'
        title = f'{names[topic]} for {feed.MONTHS[period.month-1]} {period.year}'
        extra.append(row(label, clock + ' AM', title))
    return LIST.replace('</table>', ''.join(extra) + '</table>')


ANNUAL = annual_list()


class Clock(dt.datetime):
    @classmethod
    def now(cls, tz):
        return cls(2026, 12, 26, 6, tzinfo=tz)


class BlsCalendar(unittest.TestCase):
    def test_annual_rows_require_real_time_and_use_eastern_daylight_rules(self):
        rows = feed.bls_calendar(LIST, 2027)
        self.assertEqual([r['topic'] for r in rows], ['jolts', 'jobs', 'cpi', 'ppi', 'jolts'])
        self.assertEqual([r['iso'] for r in rows], [
            '2027-01-05T15:00Z', '2027-01-08T13:30Z', '2027-01-13T13:30Z',
            '2027-01-14T13:30Z', '2027-03-30T14:00Z'])
        self.assertIn('2026 年 11 月', rows[0]['title'])
        for item in rows:
            self.assertEqual(item['source'], 'BLS')
            self.assertEqual(item['url'], 'https://www.bls.gov/schedule/2027/home.htm')
            self.assertFalse(set(item) & {'actual', 'result', 'forecast', 'delta', 'fallback', 'reviewed'})

    def test_no_partial_import_of_corrupt_or_ambiguous_rows(self):
        for body in ('', LIST+LIST, LIST.replace('Eastern', 'Pacific'),
                     LIST.replace('08:30', 'TBD'), LIST.replace('Friday, January 08', 'Friday, January 07'),
                     LIST.replace('Consumer Price Index', 'Unrecognized')):
            with self.subTest(body=body[:16]), self.assertRaises(ValueError):
                feed.bls_calendar(body, 2027)
        with self.assertRaises(ValueError):
            feed.bls_calendar(LIST, 2028)

    def test_rollover_does_not_oscillate_between_years(self):
        now = dt.datetime(2027, 12, 12, tzinfo=feed.UTC)
        items = [{'source':'BLS', 'iso':'2027-12-13T13:30Z'}]
        self.assertEqual(feed.bls_year(now, items), 2027)
        later = now + dt.timedelta(days=2)
        self.assertEqual(feed.bls_year(later, items), 2028)
        items.append({'source':'BLS', 'iso':'2028-01-07T13:30Z'})
        self.assertEqual(feed.bls_year(later, items), 2028)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name)/'calendar.json'
        self.original = dict(items=[dict(id='unchanged', source='BEA', iso='2026-12-23T13:30Z')],
                             sources={'BEA':dict(ok=True)}, checked='2026-12-24T00:00:00+00:00')
        self.file.write_text(json.dumps(self.original))

    def invoke(self, *args):
        with patch.object(feed, 'FILE', self.file), patch.object(feed.dt, 'datetime', Clock), \
                patch.object(sys, 'argv', ['calendar_feed.py', *args]), patch('builtins.print'), \
                patch.object(feed, 'urlopen', side_effect=TimeoutError) as fetch:
            feed.main()
            if args:
                fetch.assert_not_called()
        return json.loads(self.file.read_text())

    def test_offline_review_is_explicit_and_never_overwrites_live_rows(self):
        data = self.invoke('--bls-reviewed-only')
        self.assertEqual(data['checked'], self.original['checked'])
        self.assertEqual(data['sources']['BEA'], self.original['sources']['BEA'])
        self.assertEqual(data['items'][:1], self.original['items'])
        self.assertEqual(data['sources']['BLS']['count'], 48)
        self.assertFalse(data['sources']['BLS']['ok'])
        rows = data['items'][1:]
        self.assertEqual(len({r['id'] for r in rows}), 48)
        for r in rows:
            self.assertEqual((r['source'], r['fallback'], r['reviewed']), ('BLS', 'reviewed', '2026-12-26'))
            self.assertEqual(r['url'], feed.BLS.format(2027))
        with self.assertRaises(SystemExit), patch('sys.stderr'):
            self.invoke('--bls-reviewed-only')
        self.assertEqual(json.loads(self.file.read_text()), data)

    def test_failure_review_recovery_and_stale_cache(self):
        initial = self.invoke()
        status = initial['sources']['BLS']
        self.assertFalse(status['ok'])
        self.assertEqual((status['error'], status['fallback'], status['count']), ('TimeoutError', 'reviewed', 48))
        self.assertNotIn('at', status)
        self.assertEqual(initial['items'][1:], list(feed.reviewed_bls()))
        seed = self.file.parent
        (seed/'bls.html').write_text(ANNUAL)
        fresh = self.invoke('--seed', str(seed))
        self.assertTrue(fresh['sources']['BLS']['ok'])
        self.assertNotIn('fallback', fresh['sources']['BLS'])
        self.assertEqual(fresh['items'][1:], sorted(feed.bls_calendar(ANNUAL, 2027), key=lambda item:item['iso']))
        (seed/'bls.html').write_text('invalid')
        stale = self.invoke('--seed', str(seed))
        self.assertFalse(stale['sources']['BLS']['ok'])
        self.assertEqual(stale['sources']['BLS']['at'], fresh['sources']['BLS']['at'])
        self.assertEqual(stale['items'], fresh['items'])
        self.assertNotIn('fallback', stale['sources']['BLS'])

    def test_live_annual_list_reuses_fresh_cache_and_takes_reschedule(self):
        seed = self.file.parent
        (seed/'bls.html').write_text(ANNUAL)
        fresh = self.invoke('--seed', str(seed))
        # BEA and Fed have no seed, so they can retry independently.
        again = self.invoke()
        self.assertEqual(again['sources']['BLS'], fresh['sources']['BLS'])
        self.assertEqual(again['items'], fresh['items'])
        (seed/'bls.html').write_text(ANNUAL.replace('Friday, January 08', 'Monday, January 11'))
        moved = self.invoke('--seed', str(seed))
        jobs = [r['id'] for r in moved['items'] if r.get('topic')=='jobs']
        original = [r['id'] for r in fresh['items'] if r.get('topic')=='jobs']
        self.assertEqual(len(original), 12)
        self.assertEqual(original[0], 'auto-jobs-2027-01-08')
        self.assertEqual(jobs, ['auto-jobs-2027-01-11'] + original[1:])
