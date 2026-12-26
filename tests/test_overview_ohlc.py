"""Offline controls for optional same-response daily price bars."""
import datetime as dt
from copy import deepcopy
import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from feeds import market


class OverviewOHLC(unittest.TestCase):
    def setUp(self):
        self.now = dt.datetime(2026, 12, 26, 13, tzinfo=market.UTC)
        clock = patch.multiple(market, NOW=self.now, DAY=self.now.date(), START='2021-01-01')
        clock.start()
        self.addCleanup(clock.stop)

    def fixture(self, key='nasdaq', n=3):
        sym = 'usd' if key == 'us' else key
        dates = [int(self.now.timestamp()) - 86400*i for i in range(n+1, 1, -1)]
        meta = dict(symbol=market.Y[sym][0], currency='USD', dataGranularity='1d',
                    regularMarketTime=dates[-1]+18000,
                    instrumentType='FUTURE' if sym in ('gold', 'oil') else 'INDEX',
                    exchangeTimezoneName='America/Chicago' if sym == 'vix' else 'America/New_York')
        quote = dict(open=[11+i for i in range(n)], high=[15+i for i in range(n)],
                     low=[10+i for i in range(n)], close=[12+i for i in range(n)])
        return dict(meta=meta, timestamp=dates, indicators={'quote': [quote]})

    def payload(self, item):
        return json.dumps({'chart': {'result': [item], 'error': None}})

    def parse(self, item, key='nasdaq'):
        return next(market.parse(key, self.payload(item)))[1]

    def test_allowlist_and_wire_shape(self):
        self.assertEqual(set(market.OVERVIEW_OHLC), {'nasdaq','spx','usd','vix','gold','oil'})
        for key in ('nasdaq','spx','us','vix','gold','oil','dow','btc','eth','usdjpy'):
            with self.subTest(key=key):
                item = self.fixture(key)
                quote = item['indicators']['quote'][0]
                quote['open'][0] = 11.123456789
                quote['close'][0] = 12.8765432158
                quote['volume'] = [300, 900, 600]
                item['indicators']['adjclose'] = [{'adjclose': [8, 9, 10]}]
                parsed = self.parse(item, key)
                if key in ('dow','btc','eth','usdjpy'):
                    self.assertNotIn('ohlc', parsed)
                    continue
                self.assertEqual(parsed.pop('ohlc'), [
                    ['2026-12-22',11.12345679,15,10,12.87654322],
                    ['2026-12-23',12,16,11,13], ['2026-12-24',13,17,12,14]])
                item['indicators']['quote'] = [{'close': quote['close']}]
                self.assertEqual(self.parse(item, key), parsed)

    def test_metadata_does_not_authorize_another_market(self):
        for key, field, other in [('nasdaq','currency','EUR'), ('us','instrumentType','CURRENCY'),
                                  ('gold','dataGranularity','1wk'), ('oil','instrumentType','INDEX'),
                                  ('vix','exchangeTimezoneName','America/New_York'),
                                  ('nasdaq','symbol','^ixic'), ('nasdaq','regularMarketTime','1798200000')]:
            item = self.fixture(key)
            item['meta'][field] = other
            self.assertNotIn('ohlc', self.parse(item, key))
        item = self.fixture()
        item['meta']['symbol'] = '^GSPC'
        with self.assertRaises(ValueError):
            self.parse(item)

    def test_dirty_cells_never_shift_neighbours_or_synthesize_opens(self):
        for field, value in [('open',None),('open',True),('open','12'),('open',0),('low',-1),
                             ('low',1e-12),('low',12.000000001),('high',12.999999999),
                             ('high',1_000_000_001),('high',float('inf')),('open',float('nan')),
                             ('close',None),('close','13'),('close',True)]:
            with self.subTest(field=field,value=value):
                item = self.fixture()
                q = item['indicators']['quote'][0]
                q[field][1] = value
                got = self.parse(item)
                self.assertEqual(got.pop('ohlc'), [['2026-12-22',11,15,10,12],
                                                  ['2026-12-24',13,17,12,14]])
                item['indicators']['quote'] = [{'close': q['close']}]
                self.assertEqual(got, self.parse(item))

    def test_ambiguous_structure_only_loses_optional_layer(self):
        for v in (None, [], '123', [10,11], [10,11,12,13], {}):
            item = self.fixture()
            item['indicators']['quote'][0]['open'] = v
            self.assertNotIn('ohlc', self.parse(item))
        for mut in ('duplicate','reversed','extra','ambiguous','bad_time'):
            item = self.fixture()
            if mut == 'duplicate':
                item['timestamp'][1] = item['timestamp'][0]+60
            elif mut == 'reversed':
                item['timestamp'].reverse()
            elif mut == 'extra':
                item['indicators']['quote'].append({})
            elif mut == 'bad_time':
                item['timestamp'][1] = 10**20
                item['indicators']['quote'][0]['close'][1] = None
            raw = self.payload(item)
            if mut == 'ambiguous':
                raw = raw.replace('"open":', '"open": [], "open":')
            result = next(market.parse('nasdaq', raw))[1]
            self.assertNotIn('ohlc', result)
            self.assertTrue(result['points'])

    def test_only_latest_1400_valid_bars_with_exact_closes(self):
        item = self.fixture(n=1403)
        item['indicators']['quote'][0]['low'][-2] = None
        result = self.parse(item)
        candles = result['ohlc']
        self.assertEqual(len(candles), 1400)
        self.assertEqual(candles[0][0], result['points'][2][0])
        self.assertEqual([(b[0], b[4]) for b in candles],
                         result['points'][2:-2]+result['points'][-1:])

    def test_assembly_does_not_reuse_previous_bars(self):
        orig = self.parse(self.fixture())
        before = {'series': {'nasdaq': orig}}
        item = self.fixture()
        q = item['indicators']['quote'][0]
        q['open'][0] = None
        q['close'][1] = 15
        run = ('nasdaq', [('nasdaq', self.parse(item))], '', market.stamp(self.now))
        new = market.assemble([run], before)['series']['nasdaq']
        self.assertEqual(new['ohlc'], [['2026-12-23',12,16,11,15], ['2026-12-24',13,17,12,14]])
        del q['high']
        run = ('nasdaq', [('nasdaq', self.parse(item))], '', market.stamp(self.now))
        self.assertNotIn('ohlc', market.assemble([run], before)['series']['nasdaq'])
        old = market.assemble([], before)['series']['nasdaq']
        self.assertTrue(old['cached'])
        self.assertNotIn('ohlc', old)
        self.assertEqual(old['points'], orig['points'])
        self.assertEqual(len(orig['ohlc']), 3)

    def test_cached_raw_reparse_and_bad_origin(self):
        source = market.sources()['nasdaq']
        raw = self.payload(self.fixture()).encode()
        with TemporaryDirectory() as tmp, patch.object(market,'RAW',Path(tmp)):
            for url, status, headers, good in [(source[0],200,{},True),
                                               (source[0]+'x',200,{},False),
                                               (source[0],206,{},False),
                                               (source[0],200,{'Content-Range':'bytes 0-88/120'},False)]:
                reply = io.BytesIO(raw)
                reply.status,reply.headers = status,headers
                reply.geturl = lambda: url
                with patch.object(market,'urlopen',return_value=reply):
                    run = market.fetch('nasdaq',source,False,True)
                self.assertEqual(not run[2],good)
                self.assertEqual((Path(tmp)/'nasdaq').read_bytes(),raw)
            import os
            t = self.now.timestamp()-3
            os.utime(Path(tmp)/'nasdaq',(t,t))
            with patch.object(market,'urlopen') as get:
                offline = market.fetch('nasdaq',source,True,False)
                self.assertFalse(offline[2])
                self.assertEqual(offline[1][0][1], self.parse(self.fixture()))
                blocked = market.fetch('nasdaq',(source[0]+'x',15),False,True)
                self.assertTrue(blocked[2])
                self.assertEqual(offline[1],blocked[1])
                get.assert_not_called()

    def merged(self, item, prior=None, key='nasdaq', collected=None, batch=None):
        previous = {} if prior is None else {'series': {key: prior}, 'asOf': batch}
        at = market.stamp(self.now) if collected is None else collected
        run = (key, [(key, deepcopy(item))], '', at)
        return market.assemble([run], previous)['series'][key]

    def check_layer(self, item, expected, **kwargs):
        actual = self.merged(item, **kwargs)
        baseline = self.merged({k:v for k,v in item.items() if k!='ohlc'}, **kwargs)
        self.assertEqual('ohlc' in actual, expected)
        if expected:
            self.assertEqual(actual.pop('ohlc'), item['ohlc'])
        self.assertEqual(actual, baseline)

    def test_final_source_collection_and_batch_are_utc_instants(self):
        item = self.parse(self.fixture())
        for origin, collected, accepted in [
            ('2026-12-24', '2026-12-24T00:00:00Z', True),
            ('2026-12-24', '2026-12-24T01:00:00+02:00', False),
            ('2026-12-25T00:00:00+05:00', '2026-12-24T19:00:00Z', True),
            ('2026-12-24T01:00:00+02:00', '2026-12-24T18:00:00Z', False),
            ('2026-12-24T18:00:00.000001Z', '2026-12-24T13:00:00-05:00', False),
            ('2026-12-24T18:00:00Z', '2026-12-26T08:00:00-05:00', True),
            ('2026-12-24T18:00:00Z', '2026-12-26T13:00:00.000001Z', False),
            ('2026-12-24T18:00:00', '2026-12-25T13:00:00Z', False),
            ('2026-12-24', '2026-12-26T13:00:00', False),
            ('2026-12-24', '2026-12-26T13:00:00+00:60', False),
            ('2026-12-23', '2026-12-26T12:00:00Z', False),
            ('2026-02-29', '2026-12-26T12:00:00Z', False),
        ]:
            with self.subTest(origin=origin, collected=collected):
                self.check_layer(dict(item, asOf=origin), accepted, collected=collected)

    def test_legacy_points_gate_runs_after_merge_without_editing_closes(self):
        item = self.parse(self.fixture())
        for day,price,valid in [('2026-12-21', 1, True), ('2026-12-25', 2, False),
                                ('2026-11-31', 2, False), ('2026-12-22', -2, True),
                                ('2026-12-21', -1, False), ('2026-12-21', 0, False),
                                ('2026-12-21', True, False), ('2026-12-21', 1e9+1, False),
                                ('2026-12-21', 2.000000001, False)]:
            with self.subTest(day=day,price=price):
                prior = {'asOf':'2026-12-20','points':[[day,price]]}
                self.check_layer(item, valid, prior=prior)

    def test_final_bar_and_identity_checks(self):
        item = self.parse(self.fixture())
        for field, invalid in [('derived',False),('cached',1),('source','other'),('frequency','月线'),
                               ('unit','USD'),('name','其他'),('url',''),('delay',market.EARLY_NOTE),
                               ('ohlc',[]),('ohlc',item['ohlc'][::-1]),('ohlc',item['ohlc']*2),
                               ('ohlc',[['2026-12-22',11,15,10,13]]),
                               ('ohlc',[['2026-12-22',11.000000001,15,10,12]]),
                               ('ohlc',[['2026-12-22',11,10,10,12]])]:
            with self.subTest(field=field):
                self.check_layer(dict(item, **{field:invalid}), False)
        self.check_layer(dict(item,cached=True), True)

    def test_spx_correction_only_on_verified_early_close(self):
        item = self.parse(self.fixture('spx', n=1255), 'spx')
        old = dict(item, asOf='2026-12-24T21:00:00Z',retrievedAt='2026-12-25T12:00:00Z')
        result = self.merged(item, old, key='spx', batch='2026-12-25T13:00:00Z')
        self.assertEqual(result['delay'], market.EARLY_NOTE)
        self.assertEqual(result['ohlc'], item['ohlc'])
        for patch_values in ({'cached':True},{'asOf':'2026-12-24T17:59:59Z'},
                             {'asOf':'2026-12-24T21:00:00Z'}):
            self.check_layer(dict(result,**patch_values),False,key='spx')
        self.check_layer(result,False,key='spx',collected='2026-12-26T12:00:00Z')
