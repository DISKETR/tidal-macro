"""Isolated Flash-Filling fixtures. No live cache or HTTP access."""
import datetime as dt
import json
import io
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from feeds import market


TRADE = '2026-12-24'
PRIOR = '2026-12-23'
FIRST = '2027-01-27'
SECOND = '2027-03-17'


def fixture():
    def meeting(date):
        return dict(date=date, series=[
            dict(d=PRIOR, dist=[[400, .3], [375, .2], [350, .5]]),
            dict(d=TRADE, dist=[[400, .1], [425, .9]])])
    return dict(latest_trade_date=TRADE, generated_at='2026-12-25T00:00:00Z',
                trade_dates=[PRIOR, TRADE],
                target_rate=dict(history=[[PRIOR, 4, 3.75], [TRADE, 4.25, 4]]),
                meetings=[meeting(SECOND), meeting(FIRST)])


def parse(fw):
    now = dt.datetime(2026, 12, 26, tzinfo=market.UTC)
    with patch.multiple(market, DAY=now.date(), NOW=now):
        return dict(market.parse('fwpage', 'const FW = ' + json.dumps(fw) + ';'))['fedwatch']


class WatchHistory(unittest.TestCase):
    def setUp(self):
        legacy = fixture()
        del legacy['trade_dates']
        self.latest = parse(legacy)
        self.assertNotIn('history', self.latest)

    def test_historical_policy_band_is_exact_and_latest_unchanged(self):
        current = parse(fixture())
        history = current.pop('history')
        self.assertEqual(current, self.latest)
        self.assertEqual((current['base'], current['hold'], current['hike']), (400, 10, 90))
        self.assertEqual(history, [dict(date=PRIOR, base=375, meetings=[
            dict(meeting=date, dist=[[350, 50], [375, 20], [400, 30]], cut=50, hold=20, hike=30)
            for date in (FIRST, SECOND)])])

    def test_relative_grid_and_fractional_probabilities(self):
        fw = fixture()
        fw['target_rate']['history'][0] = [PRIOR, 4.02, 3.77]
        fw['meetings'][1]['series'][0]['dist'] = [[352, .123456], [377, .876544]]
        self.assertEqual(parse(fw)['history'], [dict(date=PRIOR, base=377, meetings=[
            dict(meeting=FIRST, dist=[[352, 12.3456], [377, 87.6544]], cut=12.35, hold=87.65, hike=0)])])

    def test_invalid_days_never_become_observations(self):
        for date in ('2026-02-29', '2026-12-20', '2026-12-19', '2026-12-25', '20261223',
                     '2026-12-23T00:00:00Z', '0000-01-01', None, [], {}):
            with self.subTest(date=date):
                fw = fixture()
                fw['trade_dates'][0] = fw['target_rate']['history'][0][0] = date
                for m in fw['meetings']:
                    m['series'][0]['d'] = date
                self.assertEqual(parse(fw), self.latest)
        for days in (None, {}, [], [TRADE], [PRIOR, PRIOR, TRADE]):
            self.assertEqual(parse(dict(fixture(), trade_dates=days)), self.latest)

    def test_no_duplicate_or_borrowed_policy_band(self):
        for band in (None, [], [PRIOR], [PRIOR, 4, 3.75, 1], [PRIOR, 4, 3.5], [PRIOR, 4.001, 3.751],
                     [PRIOR, True, .75], [PRIOR, float('nan'), 3.75], [PRIOR, 4, float('inf')],
                     [PRIOR, 10**500, 0], [PRIOR, '4', 3.75], ['2026-12-22', 4, 3.75]):
            fw = fixture()
            fw['target_rate']['history'][0] = band
            self.assertEqual(parse(fw), self.latest)
        fw = fixture()
        fw['target_rate']['history'].append([PRIOR, 4.25, 4])
        self.assertEqual(parse(fw), self.latest)

    def test_bad_session_does_not_change_other_meeting_or_latest(self):
        fw = fixture()
        fw['meetings'][1]['series'].pop(0)
        expected = parse(fw)
        self.assertEqual([m['meeting'] for m in expected['history'][0]['meetings']], [SECOND])
        for dist in ([], None, {}, [None], [[375]], [[375, 1, 1]], [[375, .5], [375, .5]],
                     [[375.1, 1]], [[376, 1]], [['375', 1]], [[375, True]], [[375, '1']],
                     [[375, float('nan')]], [[375, float('inf')]], [[375, .5]],
                     [[375, 1.0000001], [400, -.0000001]], [[25 * 10**20, 1]],
                     [[25 * n, 1 / 65] for n in range(65)]):
            with self.subTest(dist=dist):
                fw = fixture()
                fw['meetings'][1]['series'][0]['dist'] = dist
                self.assertEqual(parse(fw), expected)
        for bad in (None, {}, [], dict(d=PRIOR), dict(d='2026-12-22', dist=[[375, 1]])):
            fw = fixture()
            fw['meetings'][1]['series'][0] = bad
            self.assertEqual(parse(fw), expected)
        fw = fixture()
        fw['meetings'][1]['series'].append(dict(d=PRIOR, dist=[[375, 1]]))
        self.assertEqual(parse(fw), expected)

    def test_only_current_meeting_menu(self):
        fw = fixture()
        fw['meetings'][0]['series'].pop()
        fw['meetings'].append(dict(date='2026-12-09', series=[dict(d=PRIOR, dist=[[375, 1]])]))
        only = parse(fw)
        for rows in (only['meetings'], only['history'][0]['meetings']):
            self.assertEqual([row['meeting'] for row in rows], [FIRST])

    def test_window_applied_before_missing_sessions(self):
        fw = fixture()
        days = [dt.date.fromisoformat(TRADE) - dt.timedelta(days=i) for i in range(1, 55)]
        prior = [d.isoformat() for d in days if d.weekday() < 5][:31]
        fw['trade_dates'] = [TRADE] + prior
        fw['target_rate']['history'] = [[TRADE, 4.25, 4]] + [[d, 4, 3.75] for d in prior]
        for m in fw['meetings']:
            m['series'] = m['series'][1:] + [dict(d=d, dist=[[375, 1]]) for d in prior]
        self.assertEqual([r['date'] for r in parse(fw)['history']], sorted(prior[:30]))
        for m in fw['meetings']:
            m['series'].pop(1)
        self.assertEqual([r['date'] for r in parse(fw)['history']], sorted(prior[1:30]))

    def test_int_138_01_out_of_range_summary_drops_only_affected_meeting(self):
        # 100.01 is within the distribution sum tolerance but not a probability.
        for lower in (300, 400):
            fw = fixture()
            original = parse(fw)
            bad = [[lower, .5], [lower + 25, .5001]]
            fw['meetings'][0]['series'][0]['dist'] = bad
            expected = original['history'][0]['meetings']
            self.assertEqual(expected.pop()['meeting'], SECOND)
            self.assertEqual(parse(fw), original)
            fw['meetings'][1]['series'][0]['dist'] = bad
            self.assertEqual(parse(fw), self.latest)
        # A 100.01 total split between categories still satisfies both checks.
        fw = fixture()
        valid = [[375, .5], [400, .5001]]
        fw['meetings'][1]['series'][0]['dist'] = valid
        row = parse(fw)['history'][0]['meetings'][0]
        self.assertEqual(row['dist'], [[375, 50], [400, 50.01]])
        self.assertEqual((row['hold'], row['hike']), (50, 50.01))

    def test_both_distribution_and_rounded_summary_must_fit_tolerance(self):
        # Total 100.098, but published summary 33.34 + 33.34 + 33.43 = 100.11.
        fw = fixture()
        fw['meetings'][0]['series'][0]['dist'] = [[350, .33336], [375, .33336], [400, .33426]]
        row = parse(fw)['history'][0]
        self.assertEqual(row['meetings'], parse(fixture())['history'][0]['meetings'][:1])
        fw['meetings'][0]['series'][0]['dist'] = [[350, .5], [375, .501]]
        self.assertEqual(len(parse(fw)['history'][0]['meetings']), 2)

    def test_invalid_current_headline_never_promotes_a_later_meeting(self):
        for dist in ([[425, .5], [450, .5001]], [[375, .33336], [400, .33336], [425, .33426]],
                     [[400, .5], [400, .5]], [[400, float('nan')]], [[400, 1.0000001]],
                     [[400.1, 1]], [[400, True]], [[401, 1]], [], [[25 * n, 1 / 65] for n in range(65)]):
            with self.subTest(dist=dist):
                fw = fixture()
                fw['meetings'][1]['series'][1]['dist'] = dist
                with self.assertRaises(ValueError):
                    parse(fw)
                fw = fixture()
                fw['meetings'][0]['series'][1]['dist'] = dist
                current = parse(fw)
                self.assertEqual(current['meeting'], FIRST)
                self.assertEqual(current['meetings'], self.latest['meetings'][:1])
                self.assertEqual([m['meeting'] for m in current['history'][0]['meetings']], [FIRST])

    def test_reject_ambiguous_current_keys_and_bad_clocks(self):
        for clock in ('2026-12-23T23:59:59Z', '2026-12-26T00:00:01Z', '2026-12-25T1:00:00Z',
                      '2026-12-25T00:00:00', '2026-12-31'):
            with self.assertRaises(ValueError):
                parse(dict(fixture(), generated_at=clock))
        for date in ('2026-12-20', '2026-11-31', '20261224'):
            fw = fixture()
            fw['latest_trade_date'] = fw['target_rate']['history'][1][0] = date
            for meeting in fw['meetings']:
                meeting['series'][1]['d'] = date
            with self.assertRaises(ValueError):
                parse(fw)
        for date in (FIRST, '2027-01-23', '2027-02-29'):
            fw = fixture()
            fw['meetings'][0]['date'] = date
            with self.assertRaises(ValueError):
                parse(fw)
        for pos in (0, 2):
            fw = fixture()
            fw['target_rate']['history'].insert(pos, [TRADE, 4, 3.75])
            with self.assertRaises(ValueError):
                parse(fw)
            fw = fixture()
            fw['meetings'][1]['series'].insert(pos, dict(d=TRADE, dist=[[400, 1]]))
            with self.assertRaises(ValueError):
                parse(fw)
        fw = fixture()
        fw['target_rate']['history'][1][1] = float('nan')
        with self.assertRaises(ValueError):
            parse(fw)

    def test_bad_latest_reuses_valid_cache_without_advancing_its_clock(self):
        now = dt.datetime(2026, 12, 26, tzinfo=market.UTC)
        at = now - dt.timedelta(hours=1)
        bad = fixture()
        bad['meetings'][1]['series'][1]['dist'] = [[425, .5], [450, .5001]]
        original = ('const FW = ' + json.dumps(fixture())).encode()
        payload = 'const FW = ' + json.dumps(bad)

        class Response(io.BytesIO):
            status = 200
            headers = {'Content-Length': str(len(payload.encode()))}

            def geturl(self):
                return 'https://www.flash-filling.com/fedwatch'

        # fetch catches transport and parser errors alike. Record the actual
        # rejection of the downloaded page, independently of cache parsing.
        rejected = []
        real_parse = market.parse

        def observe(key, raw, **kwargs):
            try:
                yield from real_parse(key, raw, **kwargs)
            except ValueError as exc:
                rejected.append((key, raw, str(exc)))
                raise

        with TemporaryDirectory() as tmp, patch.multiple(market, RAW=Path(tmp), DAY=now.date(), NOW=now):
            path = Path(tmp) / 'fwpage'
            path.write_bytes(original)
            os.utime(path, (at.timestamp(), at.timestamp()))
            source = market.sources()['fwpage']
            before = path.stat().st_mtime_ns
            with patch.object(market, 'urlopen', return_value=Response(payload.encode())), \
                    patch.object(market, 'parse', observe):
                run = market.fetch('fwpage', source, False, True)
            self.assertEqual(rejected, [('fwpage', payload, '最近会议分布无效')])
            self.assertIn('ValueError', run[2])
            self.assertEqual(path.stat().st_mtime_ns, before)
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(market.assemble([run], {})['fedwatch'],
                             dict(parse(fixture()), retrievedAt=market.stamp(at)))
            for invalid in (now + dt.timedelta(seconds=1), now - dt.timedelta(days=2)):
                os.utime(path, (invalid.timestamp(), invalid.timestamp()))
                self.assertFalse(market.fetch('fwpage', source, True, False)[1])

    def test_previous_snapshot_cannot_restore_invalid_probabilities(self):
        now = dt.datetime(2026, 12, 26, tzinfo=market.UTC)
        def fallback(watch):
            with patch.multiple(market, DAY=now.date(), NOW=now):
                return market.assemble([], {'fedwatch': watch}).get('fedwatch')
        watch = dict(parse(fixture()), retrievedAt=market.stamp(now))
        self.assertEqual(fallback(watch), watch)
        legacy = dict(self.latest, retrievedAt=market.stamp(now))
        self.assertEqual(fallback(legacy), legacy)
        watch['history'][0]['meetings'][0]['hike'] = 100.01
        self.assertEqual(fallback(watch), legacy)
        legacy['meetings'][1]['hike'] = 100.01
        self.assertIsNone(fallback(legacy))


class WatchRefresh(unittest.TestCase):
    def setUp(self):
        self.now = dt.datetime(2026, 12, 26, 2, tzinfo=market.UTC)
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'fwpage'
        settings = patch.multiple(market, RAW=self.path.parent, DAY=self.now.date(), NOW=self.now)
        settings.start()
        self.addCleanup(settings.stop)
        self.source = market.sources()['fwpage']
        self.previous = dict(parse(fixture()), retrievedAt='2026-12-26T01:00:00Z')

    def collect(self, doc, *, url=None, status=200, headers=None, previous=None):
        response = io.BytesIO(('const FW = ' + json.dumps(doc)).encode())
        response.geturl = lambda: url or self.source[0]
        response.status = status
        response.headers = headers or {}
        with patch.object(market, 'urlopen', return_value=response):
            return market.fetch('fwpage', self.source, False, True, prior_watch=previous)

    def cache(self):
        return self.path.stat().st_mtime_ns, self.path.read_bytes()

    def test_qa_138_01_cache_and_published_version_are_independent_floors(self):
        old = dict(fixture(), generated_at='2026-12-24T22:00:00Z')
        self.assertFalse(self.collect(old)[2])
        before = self.cache()
        for hour, prior in ((21, None), (23, self.previous)):
            run = self.collect(dict(old, generated_at=f'2026-12-24T{hour}:00:00Z'), previous=prior)
            self.assertTrue(run[2])
            self.assertEqual(self.cache(), before)
            body = market.assemble([run], {'fedwatch': self.previous})
            self.assertEqual(body['fedwatch'], self.previous)
            self.assertIn('fwpage', body['errors'])
        offline = market.fetch('fwpage', self.source, True, False)
        body = market.assemble([offline], {'fedwatch': self.previous})
        self.assertEqual(body['fedwatch'], self.previous)
        self.assertIn('fwpage', body['errors'])
        newer = dict(fixture(), generated_at='2026-12-26T01:30:00Z')
        fresh = self.collect(newer, previous=self.previous)
        self.assertFalse(fresh[2])
        self.assertEqual(fresh, market.fetch('fwpage', self.source, True, False))
        self.assertEqual(market.assemble([fresh], {'fedwatch': self.previous})['fedwatch']['asOf'],
                         newer['generated_at'])

    def test_qa_138_01_compare_trade_then_generation_then_retrieval(self):
        for date, generated, retrieved in (
            (PRIOR, '2026-12-26T01:20:00Z', '2026-12-26T01:30:00Z'),
            (TRADE, '2026-12-24T23:00:00Z', '2026-12-26T01:30:00Z'),
            (TRADE, self.previous['asOf'], '2026-12-26T00:30:00Z')):
            current = dict(self.previous, date=date, asOf=generated)
            current.pop('history')
            current.pop('retrievedAt')
            run = ('fwpage', [('fedwatch', current)], '', retrieved)
            body = market.assemble([run], {'fedwatch': self.previous})
            self.assertEqual(body['fedwatch'], self.previous)
            self.assertIn('fwpage', body['errors'])

    def test_qa_138_02_reject_untrusted_or_incomplete_page_before_cache_write(self):
        wrong = 'https://example.invalid/fedwatch'
        with patch.object(market, 'urlopen') as get:
            self.assertTrue(market.fetch('fwpage', (wrong, 360), False, True)[2])
            get.assert_not_called()
        for warm in (False, True):
            if warm:
                self.assertFalse(self.collect(fixture())[2])
                before = self.cache()
            for args in (dict(url=wrong), dict(status=206), dict(headers={'Content-Length': '99999'}),
                         dict(headers={'Content-Range': 'bytes 1-3/7'})):
                run = self.collect(fixture(), **args)
                self.assertTrue(run[2])
                self.assertEqual(bool(run[1]), warm)
                if warm:
                    self.assertEqual(self.cache(), before)
                else:
                    self.assertFalse(self.path.exists())
        for key in ('source', 'url', 'frequency', 'delay', 'unexpected'):
            self.assertIsNone(market.previous_watch(dict(self.previous, **{key: wrong})))

    def test_qa_138_03_missing_middle_keeps_later_meetings(self):
        fw = fixture()
        fw['meetings'].insert(0, dict(date='2027-02-10', series=[dict(d=PRIOR, dist=[[375, 1]])]))
        self.assertEqual(parse(fw), parse(fixture()))
        fw['meetings'][-1]['series'].pop()
        with self.assertRaises(ValueError):
            parse(fw)
