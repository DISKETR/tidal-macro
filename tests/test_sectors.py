"""The extra Yahoo symbols use the existing optional daily series shape."""
import json
import unittest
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
