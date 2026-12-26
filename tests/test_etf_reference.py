"""Offline contract tests for the separate TFTC reference. All figures are invented."""
import datetime as dt
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from feeds import market


KEY = 'etfTftc'
HOME = 'https://www.tftc.io/bitcoin-etf-flows'
URL = HOME + '/data.json'
NOW = dt.datetime(2026, 12, 26, 8, tzinfo=dt.timezone.utc)
SESSIONS = tuple('2026-12-' + str(n) for n in (14, 15, 16, 17, 18, 21, 22, 23, 24))
FUNDS = 'IBIT FBTC BITB TBIT BTCO EZBC BRRR HODL BTCW MSBT GBTC BTC'.split()
TITLE = 'The Commoner Bitcoin ETF Tracker'
CREDIT = 'Data provided by SoSoValue'
META = {
    'source': TITLE + ' by TFTC · ' + CREDIT,
    'name': '美国现货 BTC ETF 净流量（TFTC 对照）',
    'frequency': '美股交易日', 'unit': '百万美元', 'url': HOME,
    'delay': 'TFTC 合计 · CC BY 4.0 · 截取近期交易日，美元换算为百万美元并四舍五入，可能修订，不计入归因',
}


def fixture():
    # A zero total with offsetting nonzero funds is meaningful. No blanks.
    rows = []
    for i, date in enumerate(SESSIONS):
        total = (i - 4) * 1000000
        parts = dict.fromkeys(FUNDS, 0)
        parts.update(IBIT=total - 200000, FBTC=300000, TBIT=-100000)
        rows.append(dict(date=date, netFlowUsd=total, perEtfUsd=parts,
                         vendorNetFlowUsd=total, totalNetAssetsUsd=111111111,
                         btcCloseUsd=12345))
    return dict(name='US Spot Bitcoin ETF Daily Flows', url=HOME, dataUrl=URL,
                trackerName=TITLE, sponsor='The Commoner', attribution=TITLE+' by TFTC, tftc.io/bitcoin-etf-flows',
                methodologyUrl=HOME+'/methodology', latestUrl=HOME+'/latest.json',
                license='https://creativecommons.org/licenses/by/4.0/',
                licenseNote="CC BY 4.0 covers TFTC's own work: the calculated Totals, records, streaks and monthly sums, the text and the charts.",
                dataProvider=dict(name='SoSoValue', credit=CREDIT, url='https://sosovalue.com/developer'),
                totalDefinition='netFlowUsd sums the listed perEtfUsd funds; without a breakdown it uses vendorNetFlowUsd.',
                units='USD', updatedThrough=SESSIONS[-1], dateModified=SESSIONS[-1]+'T22:00:00Z', days=rows)


class Reply(io.BytesIO):
    status = 200

    def geturl(self):
        return URL


class EtfReference(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.cache = Path(directory.name)
        context = patch.multiple(market, RAW=self.cache, NOW=NOW, DAY=NOW.date(), START='2021-01-01')
        context.start()
        self.addCleanup(context.stop)
        self.assertIn(KEY, market.sources())
        self.assertEqual(market.sources()[KEY][0], URL)

    def collect(self, doc):
        body = doc if isinstance(doc, str) else json.dumps(doc)
        with patch.object(market, 'urlopen', return_value=Reply(body.encode())) as request:
            run = market.fetch(KEY, market.sources()[KEY], False, True)
        self.assertEqual(request.call_count, 1)
        self.assertEqual(request.call_args.args[0].full_url, URL)
        return run

    def test_calculated_totals_only_and_original_series_unchanged(self):
        run = self.collect(fixture())
        self.assertEqual(run[2], '')
        self.assertEqual([name for name, _ in run[1]], [KEY])
        expected = dict(META, points=[[day, i-4] for i, day in enumerate(SESSIONS)],
                        asOf=SESSIONS[-1], retrievedAt='2026-12-26T08:00:00Z')
        previous = {k: dict(asOf='2026-12-11', points=[['2026-12-11', n]],
                            retrievedAt='2026-12-12T01:00:00Z')
                    for n, k in enumerate(('etf', 'ibitFlow', 'fbtcFlow'), 1)}
        old_runs = [(k, [(k, dict(s))], '', s['retrievedAt']) for k, s in previous.items()]
        assembled = market.assemble(old_runs+[run], {})
        self.assertEqual(json.loads(json.dumps(assembled['series'])), {**previous, KEY: expected})
        self.assertEqual(list(self.cache.iterdir()), [self.cache / KEY])
        self.assertEqual(json.loads((self.cache / KEY).read_bytes()),
                         {k: expected[k] for k in ('points', 'retrievedAt')})

    def assert_unusable(self, doc, day=SESSIONS[-1]):
        # Either reject the response or omit the affected observation. A stale
        # cache must never mask an accepted bad value in this test.
        with TemporaryDirectory() as tmp, patch.object(market, 'RAW', Path(tmp)):
            _, parsed, error, _ = self.collect(doc)
        if not parsed:
            self.assertTrue(error)
            return
        self.assertEqual([k for k, _ in parsed], [KEY])
        series = dict(parsed)[KEY]
        self.assertNotIn(day, dict(series['points']))
        self.assertEqual(series['asOf'], series['points'][-1][0])

    def test_reject_vendor_fallback_incomplete_and_invalid_breakdown(self):
        for bad in [None, '', '-', '0', False, True, float('nan'), float('inf')]:
            with self.subTest(value=bad):
                doc = fixture()
                doc['days'][-1]['perEtfUsd']['BITB'] = bad
                self.assert_unusable(doc)
        for missing in ['BITB', 'IBIT', 'FBTC', 'TBIT']:
            with self.subTest(missing=missing):
                doc = fixture()
                del doc['days'][-1]['perEtfUsd'][missing]
                self.assert_unusable(doc)
        doc = fixture()
        doc['days'][-1]['perEtfUsd']['ARKB'] = 0
        self.assert_unusable(doc)
        for parts in [None, {}, []]:
            doc = fixture()
            doc['days'][-1]['perEtfUsd'] = parts
            self.assert_unusable(doc)
        # The JSON decoder must not silently take just the last copy of a fund.
        text = json.dumps(fixture())
        duplicate = text.replace('"BITB": 0', '"BITB": 77, "BITB": 0')
        self.assertNotEqual(text, duplicate)
        self.assert_unusable(duplicate)

    def test_ticker_change_and_round_only_after_summing(self):
        doc = fixture()
        before = dict(doc['days'][0], date='2026-12-11', netFlowUsd=-1250000.25,
                      vendorNetFlowUsd=-1250000.25)
        parts = dict.fromkeys(FUNDS, 0)
        del parts['TBIT']
        # Rounding the two legs first would give -1.2 instead of -1.3.
        parts.update(ARKB=-1230000.20, IBIT=-20000.05)
        before['perEtfUsd'] = parts
        doc['days'][:0] = [dict(before, date='2026-11-24'), dict(before, date='2026-11-25'), before]
        _, parsed, error, _ = self.collect(doc)
        self.assertEqual(error, '')
        result = dict(parsed)[KEY]
        self.assertEqual(result['asOf'], SESSIONS[-1])
        self.assertEqual(dict(result['points'])['2026-12-11'], -1.3)
        self.assertEqual([d for d, v in result['points']], ['2026-11-25', '2026-12-11', *SESSIONS])
        modern = fixture()
        current = modern['days'][-1]['perEtfUsd']
        current['ARKB'] = current.pop('TBIT')
        self.assert_unusable(modern)

    def test_reject_estimates_partial_status_and_mismatched_totals(self):
        for change in [{'estimated': True}, {'partial': True}, {'state': 'PRELIMINARY'},
                       {'coverage': {'partial': True}}, {'netFlowUsd': None},
                       {'netFlowUsd': '4000000'}, {'netFlowUsd': 4000100, 'vendorNetFlowUsd': 4000100},
                       {'netFlowUsd': -4000000, 'vendorNetFlowUsd': -4000000}]:
            with self.subTest(change=change):
                doc = fixture()
                doc['days'][-1].update(change)
                self.assert_unusable(doc)

    def test_reject_explicit_incomplete_status_on_the_entire_batch(self):
        for change in [{'estimated': True}, {'partial': True}, {'state': 'PRELIMINARY'}]:
            with self.subTest(change=change), TemporaryDirectory() as tmp, patch.object(market, 'RAW', Path(tmp)):
                _, parsed, error, _ = self.collect({**fixture(), **change})
                self.assertFalse(parsed)
                self.assertTrue(error)
                self.assertFalse(list(Path(tmp).iterdir()))

    def test_rejected_revision_cannot_refresh_a_previous_receipt(self):
        first = self.collect(fixture())
        before = (self.cache / KEY).read_bytes()
        bad = fixture()
        bad['days'][-1]['perEtfUsd']['BTC'] = None
        with patch.object(market, 'NOW', NOW + dt.timedelta(hours=2)):
            rejected = self.collect(bad)
            result = market.assemble([rejected], {})['series'][KEY]
        self.assertTrue(rejected[2])
        self.assertTrue(result['cached'])
        self.assertEqual(result['retrievedAt'], first[3])
        self.assertEqual(result['points'], dict(first[1])[KEY]['points'])
        self.assertEqual((self.cache / KEY).read_bytes(), before)

    def test_reject_changed_units_or_credit(self):
        for change in [{'units': 'USDm'}, {'license': ''}, {'dataProvider': {'credit': 'unknown'}},
                       {'licenseNote': 'All rights reserved'}]:
            with self.subTest(change=change):
                doc = fixture()
                doc.update(change)
                self.assert_unusable(doc)

    def test_vendor_cannot_supply_an_unreported_total(self):
        for field in ['netFlowUsd', 'perEtfUsd']:
            with self.subTest(missing=field):
                doc = fixture()
                del doc['days'][-1][field]
                self.assert_unusable(doc)

    def test_bad_dates_and_duplicate_days(self):
        for bad in ['2026-12-19', '2026-12-25', '2026-12-32', '2026-12-28']:
            with self.subTest(date=bad):
                doc = fixture()
                doc['days'][-1]['date'] = doc['updatedThrough'] = bad
                doc['dateModified'] = bad + 'T22:00:00Z'
                self.assert_unusable(doc, bad)
        doc = fixture()
        doc['days'].append(doc['days'][-1].copy())
        self.assert_unusable(doc)

    def test_missing_session_not_zero_or_resurrected_from_prior_version(self):
        first = self.collect(fixture())
        previous = market.assemble([first], {})
        self.assertIn(KEY, previous['series'])
        revised = fixture()
        missing = revised['days'].pop(2)['date']
        output = market.assemble([self.collect(revised)], previous)
        series = output['series'][KEY]
        if series.get('cached'):
            self.assertTrue(output['errors'].get(KEY))
            self.assertEqual(series['points'], previous['series'][KEY]['points'])
        else:
            self.assertNotIn(missing, dict(series['points']))
