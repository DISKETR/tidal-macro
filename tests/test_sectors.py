"""The extra Yahoo symbols use the existing optional daily series shape."""
import json
import datetime as dt
import unittest
from unittest.mock import patch
from feeds import market


class SectorFeedTests(unittest.TestCase):
    def response(self, symbol):
        return {'chart': {'result': [{
            'meta': dict(symbol=symbol, currency='USD', exchangeTimezoneName='America/New_York',
                         instrumentType='ETF' if symbol == 'SOXX' else 'EQUITY', dataGranularity='1d',
                         regularMarketTime=1740430800),
            'timestamp': [1739457000, 1740407400],
            'indicators': {'quote': [{'close': [50, 100]}], 'adjclose': [{'adjclose': [40, 80]}]}
        }]}}

    def test_close_and_listing(self):
        for symbol in ['MU', 'SNDK', 'SOXX']:
            key = symbol.lower()
            self.assertEqual(market.sources()[key],
                             ('https://query1.finance.yahoo.com/v8/finance/chart/'+symbol+'?interval=1d&range=5y', 15))
            parsed = dict(market.parse(key, json.dumps(self.response(symbol))))[key]
            self.assertEqual(parsed['source'], 'Yahoo Finance · '+symbol)
            self.assertEqual(parsed['points'][-1], ('2025-02-24', 100))
            self.assertEqual(len(parsed['points']), 1 if symbol == 'SNDK' else 2)

    def test_reject_unverified_instrument(self):
        for k, value in dict(symbol='SNDK', currency='JPY', exchangeTimezoneName='UTC',
                             instrumentType='EQUITY', dataGranularity='1wk').items():
            raw = self.response('SOXX')
            raw['chart']['result'][0]['meta'][k] = value
            with self.assertRaises(ValueError):
                list(market.parse('soxx', json.dumps(raw)))

    def test_us_directory_is_optional_and_appended_after_the_existing_queue(self):
        expected = set('aapl spcx goog intc cohr tsm skhy nok amzn pltr amd asts crcl orcl soxl ram smci frvo tem tsla mrvl avgo meta crwv ant'.split())
        self.assertEqual(set(market.SECTOR_STOCKS), expected)
        self.assertEqual(len(market.STOCK_KEYS), 33)
        for day, hour, expected_ttl in [(21, 15, 360), (21, 20, 30), (21, 21, 30), (20, 21, 360)]:
            with patch.object(market, 'NOW', dt.datetime(2026, 12, day, hour, tzinfo=market.UTC)):
                sources = market.sources()
            self.assertEqual(set(list(sources)[-25:]), expected)
            for key in expected:
                self.assertEqual(sources[key], ('https://query1.finance.yahoo.com/v8/finance/chart/'
                                                 +key.upper()+'?interval=1d&range=5y', expected_ttl))
            self.assertEqual(sources['mu'][1], 15)
            self.assertEqual(sources['us'][1], 15)
            self.assertNotIn('000660.ks', sources)

    def test_new_stock_metadata_and_first_listing_are_bound_to_the_ticker(self):
        def epoch(date):
            return int(dt.datetime.fromisoformat(date+'T14:30:00+00:00').timestamp())
        for key, title in market.SECTOR_STOCKS.items():
            with self.subTest(key=key):
                symbol=key.upper()
                row=self.response(symbol)
                item=row['chart']['result'][0]
                first=market.LISTED_FROM.get(key, '2025-02-24')
                kind='ETF' if key in {'soxl','ram'} else 'EQUITY'
                item['meta'].update(firstTradeDate=epoch(first), instrumentType=kind,
                                    regularMarketTime=epoch(first)+7*3600)
                item['timestamp']=[epoch(first)-86400, epoch(first)]
                def parse():
                    return dict(market.parse(key, json.dumps(row)))[key]
                series=parse()
                self.assertEqual(series['name'], title+' '+symbol)
                self.assertEqual(series['points'][-1], (first,100))
                self.assertEqual(series['unit'], 'USD')
                self.assertEqual(series['source'], 'Yahoo Finance · '+symbol)
                if key in market.LISTED_FROM:
                    self.assertEqual(len(series['points']), 1)
                    with patch.dict(item['meta'], firstTradeDate=epoch(first)-86400):
                        with self.assertRaises(ValueError):
                            parse()
                for field, value in [('instrumentType', 'EQUITY' if kind=='ETF' else 'ETF'), ('currency','KRW'),
                                     ('symbol','OTHER'), ('dataGranularity','1m'), ('exchangeTimezoneName','UTC')]:
                    with patch.dict(item['meta'], {field:value}):
                        with self.assertRaises(ValueError):
                            parse()

    def test_bad_closes_are_not_relabelled_and_an_old_cache_cannot_fill_a_new_gap(self):
        row = self.response('AAPL')
        item = row['chart']['result'][0]
        for invalid in ([10], [1, 0], [1, -1], [True, 1], [10, '20']):
            with patch.dict(item['indicators']['quote'][0], close=invalid):
                with self.assertRaises(ValueError):
                    list(market.parse('aapl', json.dumps(row)))
        with patch.dict(item, timestamp=[1740407400, 1740407400]):
            with self.assertRaises(ValueError):
                list(market.parse('aapl', json.dumps(row)))
        old = dict(market.parse('aapl', json.dumps(row)))['aapl']
        previous = {'series': {'aapl': {**old, 'points': [('2025-02-12', 1), ('2025-02-14', 2)]}}}
        runs = [('aapl', [('aapl', old)], '', '2025-02-24T22:00:00Z')]
        result = market.assemble(runs, previous)
        self.assertEqual(result['series']['aapl']['points'], [('2025-02-12',1),('2025-02-13',50),('2025-02-24',100)])
        stale = market.assemble([('aapl', [], 'unavailable', '')], previous)
        self.assertTrue(stale['series']['aapl']['cached'])
        self.assertEqual(stale['errors'], {'aapl':'unavailable'})
