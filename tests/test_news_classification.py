"""RSS ingestion and retained URL rows, with all network access replaced."""
import json
import runpy
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from xml.sax.saxutils import escape

from feeds import refresh


BINANCE = "Binance responds to Coinbase's Armstrong: What looked like noise was actually progress in technology"
CRYPTO = "Speculation isn't dying, it's relocating, crypto execs tell Coinbase CEO Armstrong"
DEFINITION = 'It’s time to update the store-of-value definition in the age of AI and hacking'


class NewsClassification(unittest.TestCase):
    def test_tokens_and_company_actions(self):
        for raw in (BINANCE, DEFINITION, 'MSTR2', 'Xmstr', 'MSTRategy', 'microstrategyx',
                    'deficit', 'indefinite', 'marketing strategy raises awareness',
                    'Strategy raises questions', 'Strategy raises 5 concerns', 'Trading strategy buys shares', 'corporate cuts'):
            with self.subTest(raw=raw):
                self.assertEqual(refresh.classify('crypto', raw), ('other', 2))
        for raw in ('NASDAQ:MSTR', '持有$mstr股份', 'MicroStrategy’s results', 'Strategy buys more bitcoin',
                    'Strategy sells 120 BTC', 'Strategy buys back preferred shares', "Saylor’s Strategy raises $1 billion", 'Strategy raises capital'):
            with self.subTest(raw=raw):
                self.assertEqual(refresh.classify('crypto', raw), ('mstr', 4))
        for raw in (CRYPTO, 'DeFi protocol', 'Armstrong on bitcoin', '看DeFi协议'):
            self.assertEqual(refresh.classify('crypto', raw), ('btc', 3))

    def test_standalone_copy_still_checks_issuer_and_token_boundaries(self):
        with TemporaryDirectory() as tmp:
            script = Path(tmp) / 'feeds' / 'refresh.py'
            script.parent.mkdir()
            shutil.copyfile(refresh.__file__, script)
            standalone = runpy.run_path(str(script))['classify']
            for raw in (BINANCE, CRYPTO, DEFINITION, 'Strategy buys 1,200 more BTC',
                        'Strategy raises 5 concerns', 'NASDAQ:MSTR', 'MicroStrategy outlook', 'DeFi'):
                self.assertEqual(standalone('crypto', raw), refresh.classify('crypto', raw))

    def test_priority_and_source_exceptions(self):
        for name, raw, topic, score in [
            ('crypto', 'MSTR funding rates', 'funding', 4),
            ('crypto', 'MSTR shares after FOMC statement', 'fed', 5),
            ('crypto', 'Bitcoin ETF and MSTR', 'etf', 4),
            ('crypto', 'MSTR insolvency', 'corporate', 2),
            ('crypto', 'Armstrong says Bitcoin open interest falls', 'oi', 4),
            ('sec', 'MSTR asks whether to file', 'sec', 1),
            ('sec', 'MSTR and Ether', 'sec', 3),
            ('ecb', 'Monetary policy decisions', 'ecb', 4),
            ('speech', 'Strategy buys bitcoin', 'speech', 3),
        ]:
            with self.subTest(raw=raw):
                self.assertEqual(refresh.classify(name, raw), (topic, score))

    def test_new_rss_and_retained_cache_share_rules_even_on_outage(self):
        raw = [BINANCE, CRYPTO, DEFINITION, 'MicroStrategy buys 10 BTC']
        expected = [('other', 2), ('btc', 3), ('other', 2), ('mstr', 4)]
        items = ''.join(f'<item><title>{escape(title)}</title><link>https://example.org/{i}</link>'
                        '<pubDate>Fri, 25 Dec 2026 12:00:00 GMT</pubDate></item>'
                        for i, title in enumerate(raw))
        with TemporaryDirectory() as tmp, patch.object(refresh, 'OUT', Path(tmp)):
            root = Path(tmp)
            (root / 'crypto.raw').write_text('<rss><channel>' + items + '</channel></rss>', encoding='utf8')
            with patch.object(refresh.sys, 'argv', ['refresh.py', '--seed', tmp]):
                fresh = refresh.one('crypto')
            self.assertEqual([(r['topic'], r['score']) for r in fresh], expected)
            cache = root / 'news.json'
            stale = [dict(r, topic='mstr', score=4, title='旧译') for r in fresh]
            cache.write_text(json.dumps(dict(items=stale, sources={})))
            with patch.object(refresh, 'one', side_effect=OSError('offline')):
                refresh.news()
            saved = json.loads(cache.read_text())
            self.assertEqual(saved['items'], [dict(r, topic=t, score=v) for r, (t, v) in zip(stale, expected)])
            self.assertTrue(all(not state['ok'] for state in saved['sources'].values()))
            replacement = dict(fresh[0], raw='Bitcoin update', title='Bitcoin update', topic='btc', score=3)
            with patch.object(refresh, 'one', side_effect=lambda name: [replacement] if name == 'crypto' else []):
                refresh.news()
            rows = json.loads(cache.read_text())['items']
            self.assertEqual(len(rows), len(fresh))
            self.assertEqual(rows[0], replacement)
            self.assertEqual(rows[1:], saved['items'][1:])
