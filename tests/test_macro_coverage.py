"""Offline checks for BEA levels and independent ETF totals."""
import datetime as dt
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from feeds import market


# Nov 2026 and 2026-Q3 observations, as read on 2026-12-26.
LEVELS = {
    'pce': ('PCEPI', '2026-11-01', '132.847'),
    'corepce': ('PCEPILFE', '2026-11-01', '131.710'),
    'gdp': ('GDPC1', '2026-07-01', '24663.360'),
}


class Response(io.BytesIO):
    def __init__(self, url, data, status=200):
        super().__init__(data)
        self.url, self.status = url, status

    def geturl(self):
        return self.url


class MacroCoverage(unittest.TestCase):
    def setUp(self):
        now = dt.datetime(2026, 12, 26, 8, tzinfo=market.UTC)
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        settings = patch.multiple(market, NOW=now, DAY=now.date(), START='2021-01-01', RAW=self.folder)
        settings.start()
        self.addCleanup(settings.stop)

    def read(self, key, rows):
        raw = 'observation_date,' + LEVELS[key][0] + '\n' + rows
        return dict(market.parse(key, raw))[key]

    def test_statistical_dates_and_original_units(self):
        for key, (code, date, value) in LEVELS.items():
            with self.subTest(key=key):
                item = self.read(key, date + ',' + value)
                self.assertEqual(item['points'], [(date, float(value))])
                self.assertEqual(item['asOf'], date)
                self.assertEqual(item['source'], '美国经济分析局 · FRED ' + code)
                self.assertEqual(item['url'], 'https://fred.stlouisfed.org/series/' + code)
                self.assertEqual(market.sources()[key], ('https://fred.stlouisfed.org/graph/fredgraph.csv?id=' + code, 360))
                self.assertEqual(item['frequency'], '季度' if key == 'gdp' else '月度')
                self.assertEqual(item['unit'], '十亿链式2017年美元' if key == 'gdp' else '指数（2017=100）')
                for label in ('水平', '非公告日', '增速', '后续修订'):
                    self.assertIn(label, item['delay'])

    def test_malformed_mislabeled_and_unfinished_periods(self):
        for key, (_, date, value) in LEVELS.items():
            row = date + ',' + value
            invalid = [row + '\n' + row, row + '\n2026-01-01,1', row + ',1',
                       '2026-04-02,1', '2026-12-01,1', '2027-01-01,1', '20261101,1']
            if key == 'gdp':
                invalid += ['2026-08-01,1', '2026-10-01,1']
            for v in ('NaN', 'inf', '1e8', '1.1234', '-1', '0.000', '1000000000', '.', ''):
                invalid.append(date + ',' + v)
            for body in invalid:
                with self.subTest(key=key, body=body), self.assertRaises(ValueError):
                    self.read(key, body)
            with self.assertRaises(ValueError):
                list(market.parse(key, 'observation_date,OTHER\n' + row))

    def test_new_vintage_replaces_revisions_and_preserves_holes(self):
        old = self.read('pce', '2026-08-01,128\n2026-09-01,129\n2026-10-01,130')
        prior = {'series': {'pce': dict(old, retrievedAt='2026-11-25T14:00:00Z')}}
        for bad in [False, True]:
            previous = json.loads(json.dumps(prior))
            if bad:
                previous['series']['pce']['url'] = 'https://fred.stlouisfed.org/series/PCEPILFE'
            new = self.read('pce', '2026-09-01,.\n2026-10-01,132.773\n2026-11-01,132.847')
            result = market.assemble([('pce', [('pce', new)], '', market.stamp(market.NOW))], previous)
            self.assertEqual(result['series']['pce']['points'], [('2026-10-01', 132.773), ('2026-11-01', 132.847)])
            self.assertNotIn('cached', result['series']['pce'])

    def test_failed_refresh_and_stale_response_keep_only_verified_history(self):
        old = self.read('gdp', '2026-07-01,24663.360')
        old['retrievedAt'] = '2026-12-23T13:42:00Z'
        previous = {'series': {'gdp': old}}
        failure = ('gdp', [], 'unavailable', '')
        stale = ('gdp', [('gdp', self.read('gdp', '2026-04-01,1'))], '', market.stamp(market.NOW))
        for run in (failure, stale):
            out = market.assemble([run], previous)
            self.assertEqual(out['series']['gdp'], dict(old, cached=True))
            self.assertIn('gdp', out['errors'])
        for change in ({'derived': True}, {'source': 'other'}, {'points': [['2026-07-01', True]]},
                       {'asOf': '2026-04-01'}, {'retrievedAt': '2026-09-30T23:59:59Z'},
                       {'retrievedAt': '2027-01-01T00:00:00Z'}):
            with self.subTest(change=change):
                out = market.assemble([failure], {'series': {'gdp': dict(old, **change)}})
                self.assertNotIn('gdp', out['series'])

    def test_bad_network_responses_keep_cache_time_and_bytes(self):
        source = market.sources()['corepce']
        url = source[0]
        data = b'observation_date,PCEPILFE\n2026-11-01,131.710\n'
        path = self.folder / 'corepce'
        with patch.object(market, 'urlopen', return_value=Response(url, data)) as get:
            success = market.fetch('corepce', source, False, True)
        self.assertEqual(get.call_args.args[0].get_header('Accept'), 'text/csv')
        self.assertEqual(success[2], '')
        at = market.NOW - dt.timedelta(days=1)
        os.utime(path, (at.timestamp(), at.timestamp()))
        for response in (Response(url, data.replace(b'PCEPILFE', b'PCEPI')),
                         Response(url, data, 206), Response(url.replace('PCEPILFE', 'PCEPI'), data),
                         Response('https://example.org/', data)):
            with patch.object(market, 'urlopen', return_value=response):
                result = market.fetch('corepce', source, False, True)
            self.assertEqual(path.read_bytes(), data)
            self.assertIn('刷新失败', result[2])
            cached = market.assemble([result], {})['series']['corepce']
            self.assertTrue(cached['cached'])
            self.assertEqual(cached['retrievedAt'], market.stamp(at))
        for at in (market.NOW + dt.timedelta(days=1), market.NOW.replace(month=11)):
            os.utime(path, (at.timestamp(), at.timestamp()))
            self.assertFalse(market.fetch('corepce', source, True, False)[1])

    def tftc(self):
        def day(date, value):
            funds = dict.fromkeys('IBIT FBTC BITB BTCO EZBC BRRR HODL BTCW MSBT GBTC BTC'.split(), 0)
            funds['ARKB' if date < '2026-12-14' else 'TBIT'] = value
            return dict(date=date, netFlowUsd=value, vendorNetFlowUsd=value, totalNetAssetsUsd=1,
                        btcCloseUsd=2, perEtfUsd=funds)
        return dict(units='USD', dataUrl='https://www.tftc.io/bitcoin-etf-flows/data.json',
                    license='https://creativecommons.org/licenses/by/4.0/',
                    licenseNote="CC BY 4.0 covers TFTC's own work: the calculated Totals, records",
                    trackerName='The Commoner Bitcoin ETF Tracker',
                    dataProvider=dict(credit='Data provided by SoSoValue'),
                    totalDefinition='netFlowUsd sums the listed perEtfUsd funds;',
                    updatedThrough='2026-12-24', dateModified='2026-12-24T22:00:00Z',
                    days=[day('2026-11-24', 1), day('2026-12-11', -1250000),
                          day('2026-12-14', 0), day('2026-12-24', 3050000)])

    def request_tftc(self, doc, url=None, status=200):
        source = market.sources()['etfTftc']
        payload = doc if isinstance(doc, bytes) else json.dumps(doc).encode()
        with patch.object(market, 'urlopen', return_value=Response(url or source[0], payload, status)):
            return market.fetch('etfTftc', source, False, True)

    def test_independent_totals_and_aggregate_only_cache(self):
        doc = self.tftc()
        run = self.request_tftc(doc)
        self.assertFalse(run[2])
        body = market.assemble([run], {})
        self.assertEqual(set(body['series']), {'etfTftc'})
        item = body['series']['etfTftc']
        self.assertEqual(item['points'], [('2026-12-11', -1.3), ('2026-12-14', 0), ('2026-12-24', 3.1)])
        self.assertEqual(item['asOf'], '2026-12-24')
        self.assertEqual(item['url'] + '/data.json', doc['dataUrl'])
        self.assertIn('CC BY 4.0', item['delay'])
        cache = self.folder / 'etfTftc'
        original = cache.read_bytes()
        self.assertEqual(json.loads(original), dict(points=[list(p) for p in item['points']],
                                                   retrievedAt=item['retrievedAt']))
        offline = market.fetch('etfTftc', market.sources()['etfTftc'], True, False)
        self.assertEqual(market.assemble([offline], {}), body)
        for bad in (dict(doc, units='EUR'), dict(doc, days=doc['days'][:-1],
                    updatedThrough='2026-12-14', dateModified='2026-12-14T22:00:00Z')):
            failed = self.request_tftc(bad)
            self.assertTrue(failed[2])
            self.assertTrue(market.assemble([failed], body)['series']['etfTftc']['cached'])
            self.assertEqual(original, cache.read_bytes())
        del doc['days'][2]
        revised = market.assemble([self.request_tftc(doc)], body)
        self.assertEqual(revised['series']['etfTftc']['points'], item['points'][::2])
        cache.write_bytes(b'{"points":[["2026-12-24",1]],"retrievedAt":"2026-12-25T00:00:00Z","raw":1}')
        self.assertFalse(market.fetch('etfTftc', market.sources()['etfTftc'], True, False)[1])

    def test_tftc_unverified_never_enters_any_flow(self):
        doc = self.tftc()
        for field in ('license', 'licenseNote', 'units', 'dataUrl', 'dateModified', 'updatedThrough',
                      'dataProvider', 'totalDefinition', 'trackerName'):
            self.assertFalse(self.request_tftc(dict(doc, **{field: 'wrong'}))[1], field)
        for field, value in [('date', '2026-12-11'), ('date', '2026-12-13'), ('date', '2026-12-15T00:00Z'),
                             ('date', '2026-12-29'), ('state', 'pending'), ('netFlowUsd', 1),
                             ('vendorNetFlowUsd', 1), ('perEtfUsd', {}), ('perEtfUsd', None)]:
            bad = self.tftc()
            bad['days'][2][field] = value
            self.assertFalse(self.request_tftc(bad)[1], field)
        for value in (True, '0', None, float('nan'), 5):
            bad = self.tftc()
            bad['days'][2]['perEtfUsd']['TBIT'] = value
            self.assertFalse(self.request_tftc(bad)[1])
        funds = doc['days'][2]['perEtfUsd']
        funds['ARKB'] = funds.pop('TBIT')
        self.assertFalse(self.request_tftc(doc)[1])
        raw = json.dumps(self.tftc()).replace('"IBIT":', '"IBIT":0,"IBIT":').encode()
        self.assertFalse(self.request_tftc(raw)[1])
        self.assertFalse(self.request_tftc(self.tftc(), status=206)[1])
        self.assertFalse(self.request_tftc(self.tftc(), url='https://example.org/')[1])
        self.assertFalse((self.folder / 'etfTftc').exists())
        previous = {'series': {k: {'asOf': '2026-12-11', 'points': [['2026-12-11', 5]]}
                               for k in ('etf', 'ibitFlow', 'fbtcFlow')}}
        self.assertEqual(market.assemble([self.request_tftc(doc)], previous)['series'],
                         market.assemble([], previous)['series'])

    def test_tftc_clock_and_closed_dates(self):
        for date in ('2026-12-25', '2026-12-26', '2026-12-28', '2026-12-32'):
            doc = self.tftc()
            doc.update(updatedThrough=date, dateModified=date + 'T22:00:00Z')
            doc['days'][-1]['date'] = date
            self.assertFalse(self.request_tftc(doc)[1])
        with patch.object(market, 'NOW', market.NOW.replace(day=24, hour=21, minute=59)):
            self.assertFalse(self.request_tftc(self.tftc())[1])
