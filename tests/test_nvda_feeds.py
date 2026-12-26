"""Offline checks for the independent NVDA evidence archive."""
import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch
from xml.sax.saxutils import escape

from feeds import refresh as r

AT = '2026-12-19T02:00:00Z'
PUB = '2026-12-17T21:01:00Z'
DATE = 'Thu, 17 Dec 2026 16:01:00 -0500'


def item(source='blog', slug='launch', title='NVIDIA launches a chip', iso=PUB):
    return dict(source=source, iso=iso, title=title, url=r.NVDA_LINKS[source][0] + slug)


def rss(row, pub=DATE, publisher=''):
    return ('<rss><channel><item><title>' + escape(row['title']) + '</title><link>' +
            escape(row['url']) + '</link><pubDate>' + pub + '</pubDate>' + publisher +
            '</item></channel></rss>')


class NvdaSources(unittest.TestCase):
    def test_rss_requires_zoned_publication_and_safe_xml(self):
        self.assertEqual(r.nvda_rss('blog', rss(item())), [item()])
        for bad in ('', 'Thu, 17 Dec 2026 16:01:00', DATE[:-5] + '-0000',
                    DATE[:-5] + '+0180', DATE.replace('17', '39'), DATE + ' UTC+7'):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                r.nvda_rss('blog', rss(item(), bad))
        for bad in ('<rss/>', '<!DOCTYPE rss>' + rss(item()),
                    rss(item()).replace('<title>', '<title>old</title><title>'),
                    rss(item()).replace('<title>', '<title><i/>')):
            with self.assertRaises(ValueError):
                r.nvda_rss('blog', bad)

    def test_all_wire_publishers_must_match_rss_identity(self):
        for name, domain in r.NVDA_PRESS.items():
            row = item('wire', 'abc-123_A', 'NVIDIA expands capacity - ' + name)
            node = f'<source url="{domain}">{name}</source>'
            feed = rss(dict(row, url=row['url']+'?oc=5'), publisher=node)
            self.assertEqual(r.nvda_rss('wire', feed), [row])
            for bad in (feed.replace(domain, domain+'.example'), feed.replace(node, ''),
                        feed.replace(node, node+node), feed.replace(' - '+name, ' - Fake'),
                        feed.replace('oc=5', 'oc=56'), feed.replace('NVIDIA', 'Other')):
                self.assertEqual(r.nvda_rss('wire', bad), [])
        self.assertEqual(len(r.NVDA_PRESS), 8)

    def test_vendor_canonicalization_and_media_filter(self):
        row = item('micron', 'quarter/2026/')
        feed = rss(row).replace('https://', 'http://')
        self.assertEqual(r.nvda_rss('micron', feed), [row])
        self.assertEqual(r.nvda_rss('micron', feed.replace('.com/', '.com.example/')), [])
        yahoo = item('media', 'chip.html')
        self.assertEqual(r.nvda_rss('media', rss(yahoo)), [yahoo])
        self.assertEqual(r.nvda_rss('media', rss(item('media', title='Other company'))), [])
        self.assertEqual(r.nvda_rss('media', rss(item('media', 'chip?next=somewhere'))), [])

    def test_policy_uses_inspection_not_publication_or_effective_date(self):
        doc = dict(document_number='2026-12345', agencies=[dict(slug='industry-and-security-bureau')],
                   publication_date='2026-12-22', title='Later revision')
        result = dict(doc, title='Advanced computing export controls',
                      filed_at='2026-12-18T12:30:00.000-05:00',
                      html_url=r.NVDA_LINKS['policy'][0]+'2026-12345/export')
        listing = json.dumps(dict(results=[doc]))
        with patch.object(r, 'nvda_read', return_value=json.dumps(dict(result, title=result['title']+'  '))) as read:
            self.assertEqual(r.nvda_policy(listing), [
                item('policy', '2026-12345/export', result['title'], '2026-12-18T17:30:00Z')])
            read.assert_called_once_with(r.NVDA_FR+'public-inspection-documents/2026-12345.json')
            for change in (dict(filed_at='2026-12-18'), dict(filed_at=None), dict(agencies=[]),
                           dict(title='Unrelated notice'), dict(html_url=result['html_url'].replace('12345', '54321'))):
                read.return_value = json.dumps(dict(result, **change))
                self.assertEqual(r.nvda_policy(listing), [])
            read.return_value = json.dumps(dict(result, document_number='2026-99999'))
            with self.assertRaises(ValueError):
                r.nvda_policy(listing)
            read.reset_mock()
            with self.assertRaises(ValueError):
                r.nvda_policy(listing.replace('12345', '../x'))
            read.assert_not_called()

    def test_private_paths_title_and_link_boundaries(self):
        slug = 'sk-' + 'hynix-new-product'
        for suffix in ('', '/', 'a//', '.', '../x', 'a/./b', 'a%2fb', 'a#x', 'a?x', 'a b',
                       'a\\b', '非ASCII', slug, 'x'*1500):
            with self.subTest(suffix=suffix):
                self.assertFalse(r.nvda_url('sk', r.NVDA_LINKS['sk'][0]+suffix))
        for prefix in ('http://news.skhynix.com', 'https://news.skhynix.com:443',
                       'https://x@news.skhynix.com', 'https://news.skhynix.com.example'):
            self.assertFalse(r.nvda_url('sk', prefix+'/en/test'))
        for bad in ('', 'a ', ' b', '<tag>', 'a://b', 'a\x01', 'a\u200bb', 'a\ud800b',
                    'a\u2028b', 'a\u2029b', 'a'*301, slug, 'a%2Fhome%2Fb'):
            self.assertFalse(r.nvda_title(bad))
        self.assertTrue(r.nvda_title('新'*300))
        self.assertEqual(r.nvda_rss('blog', rss(item(title='&lt;tag&gt;'))), [])

    def test_bounded_read_and_redirect_refusal(self):
        url = r.NVDA_SOURCES['arm']
        self.assertIsNone(r.NoNvdaRedirect().redirect_request(None))
        with patch.object(r.urllib.request, 'build_opener') as opener:
            response = MagicMock(status=200, headers={})
            response.geturl.return_value = url
            opener.return_value.open.return_value.__enter__.return_value = response
            response.read.return_value = b'hello'
            self.assertEqual(r.nvda_read(url), 'hello')
            response.read.assert_called_once_with(1_000_001)
            self.assertEqual(opener.return_value.open.call_args.kwargs['timeout'], 5)
            for payload in (b'', b'x'*1_000_001):
                response.read.return_value = payload
                with self.assertRaises(ValueError):
                    r.nvda_read(url)
            response.read.return_value = b'hello'
            response.headers = {'Content-Range':'bytes 0-4/20'}
            with self.assertRaises(ValueError):
                r.nvda_read(url)


class NvdaCache(unittest.TestCase):
    def test_old_and_new_clocks_checked_independently(self):
        previous = dict(checked=PUB.replace('Z', '+00:00'), nvda=dict(
            sources={'blog':dict(ok=True, at=PUB), 'wire':dict(ok=True, at=AT)},
            items=[dict(item(), raw='discard', facts={'revenueM':1}), item('blog', 'late', 'later', AT),
                   item('wire', 'old', 'NVDA old - CNBC'), item('blog', 'x', 'x://y'),
                   item('blog', 'sk-'+'hynix-new-product', 'private path'), None]))
        cached = r.nvda_merge(previous, {}, AT)
        self.assertEqual(cached['items'], [item()])
        self.assertEqual(cached['sources']['blog'], dict(ok=False, at=PUB))
        self.assertEqual(cached['sources']['wire'], dict(ok=False, at=None))
        self.assertEqual(set(cached['sources']), set(r.NVDA_SOURCES))
        received = {'blog': (AT, [item(iso='2026-12-20T00:00:00Z', slug='future', title='new'),
                                   item(iso='2026-02-30T00:00:00Z', slug='bad', title='bad')]),
                    'media': (AT, []), 'arm': ('2026-12-31T00:00:00Z', [])}
        result = r.nvda_merge(previous, received, AT)
        self.assertEqual(result['items'], [item()])
        self.assertEqual(result['sources']['media'], dict(ok=True, at=AT))
        self.assertEqual(result['sources']['arm'], dict(ok=False, at=None))
        self.assertEqual(result['sources']['blog'], dict(ok=True, at=AT))

    def test_no_retiming_retitle_or_repost_and_stable_order(self):
        first = item('wire', 'id1', 'NVIDIA launches GPU - Reuters')
        second = item('wire', 'id2', 'NVIDIA launches GPU - WSJ', AT)
        retitle = dict(first, title='NVIDIA in the news - Reuters', iso=AT)
        received = {'wire': (AT, [second, first, retitle]), 'blog': (AT, [item()])}
        result = r.nvda_merge({}, received, AT)
        self.assertCountEqual(result['items'], [first, item()])
        previous = dict(checked=AT, nvda=result)
        self.assertEqual(r.nvda_merge(previous, received, AT), result)

    def test_distinct_credit_articles_survive_reversals_and_36h_boundary(self):
        down = "S&P lowers NVIDIA credit rating - Reuters"
        up = "S&P raises NVIDIA credit rating - Reuters"
        first = item('wire', 'a', down, '2026-12-16T17:12:23Z')
        reversal = item('wire', 'b', up, '2026-12-17T16:12:23Z')
        # The consumer needs all distinct articles, even at exactly 36h,
        # to apply its own inclusive boundary and reversal reset.
        for stamp, earlier in [('2026-12-17T17:12:23Z', [reversal, first]),
                               ('2026-12-18T05:12:23Z', [first]),
                               ('2026-12-18T05:12:24Z', [first])]:
            last = item('wire', 'c', down, stamp)
            rows = [last, *earlier]
            batch = r.nvda_merge({}, {'wire': (AT, rows)}, AT)
            self.assertEqual(batch['items'], rows)
            cached = r.nvda_merge({}, {'wire': (AT, earlier)}, AT)
            old = dict(checked=AT, nvda=cached)
            self.assertEqual(r.nvda_merge(old, {'wire': (AT, [last])}, AT), batch)
            # Reusing the same URL cannot move the original action forward.
            repeat = dict(last, url=first['url'])
            self.assertEqual(r.nvda_merge(old, {'wire': (AT, [repeat])}, AT), cached)

    def test_credit_exception_does_not_admit_stock_calls_or_ordinary_reposts(self):
        for headline, expected in [('Moody’s raises NVDA’s issuer credit rating', 2),
                                   ('NVIDIA credit rating upgraded by Fitch Ratings', 2),
                                   ('S&P Global Ratings downgrades NVIDIA by one notch', 2),
                                   ('Fitch downgrades NVIDIA long-term issuer credit rating', 2),
                                   ('S&P lowers NVIDIA stock rating', 1),
                                   ('S&P lowers NVIDIA credit rating outlook', 1),
                                   ('Fitch may lower NVIDIA credit rating', 1),
                                   ('NVIDIA launches a chip', 1)]:
            for source in ('wire', 'media'):
                with self.subTest(headline=headline, source=source):
                    rows = [item(source, name, headline+(' - '+name if source=='wire' else ''))
                            for name in ('Reuters', 'CNBC')]
                    result = r.nvda_merge({}, {source: (AT, rows)}, AT)
                    self.assertEqual(len(result['items']), expected)

    def test_caps_leave_space_for_official_sources(self):
        rows = [item('wire', str(i), f'NVIDIA {i} - CNBC', AT) for i in range(300)]
        official = [item('blog', str(i), f'Post {i}') for i in range(200)]
        result = r.nvda_merge({}, {'wire': (AT, rows), 'blog': (AT, official)}, AT)['items']
        self.assertEqual(len(result), 360)
        self.assertEqual(sum(x['source']=='blog' for x in result), 130)
        self.assertEqual([x['iso'] for x in result], [AT]*230 + [PUB]*130)

    def test_first_poll_backfills_once_and_stops_on_error(self):
        with patch.object(r, 'nvda_read', side_effect=[rss(item('wire', 'id1', 'NVDA news - CNBC'),
                          publisher='<source url="https://www.cnbc.com">CNBC</source>'), OSError()]) as read:
            _, rows = r.nvda_poll('wire', r.nvda_merge({}, {}, AT))
            self.assertEqual(len(rows), 1)
            self.assertEqual(read.call_count, 2)
        with patch.object(r, 'nvda_read', return_value=rss(item('wire'))) as read:
            r.nvda_poll('wire', r.nvda_merge({}, {'wire': (AT, [])}, AT))
            read.assert_called_once_with(r.NVDA_SOURCES['wire'])

    def test_failed_source_not_promoted_and_main_feed_independent(self):
        def poll(key, cold):
            if key == 'blog':
                raise OSError('fixture')
            return AT, [item('arm')] if key == 'arm' else []

        with TemporaryDirectory() as tmp, patch.object(r, 'OUT', Path(tmp)), \
             patch.object(r, 'one', return_value=[]), patch.object(r, 'nvda_poll', side_effect=poll), \
             patch.object(r, 'nvda_clock', return_value=AT), patch.object(r, 'now', return_value=AT), \
             patch.object(sys, 'argv', ['refresh.py', '--news-only']):
            path = Path(tmp)/'news.json'
            old = dict(items=[], sources={}, checked=PUB, nvda=dict(
                sources={'blog':dict(ok=True, at=PUB)}, items=[item()]))
            path.write_text(json.dumps(old))
            with patch.object(r, '__name__', '__main__'):
                r.main()
            feed = json.loads(path.read_text())
            self.assertEqual(set(feed['sources']), {label for label, _ in r.FEEDS.values()})
            self.assertEqual(feed['items'], [])
            self.assertEqual(feed['nvda']['sources']['blog'], dict(ok=False, at=PUB))
            self.assertCountEqual(feed['nvda']['items'], [item(), item('arm')])
            with patch.object(r, 'nvda_refresh', side_effect=RuntimeError('fixture')):
                r.news(include_nvda=True)
            stale = json.loads(path.read_text())
            self.assertEqual(stale['nvda']['items'], feed['nvda']['items'])
            self.assertFalse(any(v['ok'] for v in stale['nvda']['sources'].values()))

    def test_seed_never_opens_network(self):
        with TemporaryDirectory() as tmp, patch.object(r, 'OUT', Path(tmp)), \
             patch.object(sys, 'argv', ['refresh.py', '--seed', tmp]), \
             patch.object(r, 'nvda_refresh') as fetch, patch.object(r.urllib.request, 'urlopen') as network:
            with patch.object(r, '__name__', '__main__'):
                r.main()
            fetch.assert_not_called()
            network.assert_not_called()
            self.assertNotIn('nvda', json.loads((Path(tmp)/'news.json').read_text()))


class NvdaFinancials(unittest.TestCase):
    # Minimal reconstructed cells from NVIDIA IR's Nov 17 release, not a
    # capture. Keep sequential, prior-year and YTD numbers distinct.
    title = 'NVIDIA Announces Financial Results for Third Quarter Fiscal 2027'
    published = '2026-11-17T21:20:00Z'
    release = item('nvidia', '2026/'+title.replace(' ', '-')+'/default.aspx', title, published)
    actual = dict(revenueM=115844, yoyPct=103, outlookM=130000)
    summary = """<h3>Q3 Fiscal 2027 Summary</h3><table>
      <tr><th>GAAP</th></tr><tr><td>($ in billions, except earnings per share)</td>
      <td>Q3 FY27</td><td>Q2 FY27</td><td>Q3 FY26</td><td>Q/Q*</td><td>Y/Y*</td></tr>
      <tr><td>Revenue</td><td>$115.8</td><td>$96.2</td><td>$57.0</td><td>20 %</td><td>103 %</td></tr>
      <tr><td>Gross margin</td></tr></table>"""
    guidance = """<h3>Outlook</h3><p>NVIDIA&rsquo;s outlook for the fourth quarter of fiscal 2027,
      which includes an additional week, is as follows:</p>
      <li>Revenue is expected to be $130.0 billion, plus or minus 3%.</li>"""
    statement = """<table><tr><td>NVIDIA CORPORATION</td></tr>
      <tr><td>CONDENSED CONSOLIDATED STATEMENTS OF INCOME</td></tr>
      <tr><td>(In millions, except per share data)</td></tr><tr><td>(Unaudited)</td></tr>
      <tr><td>Three Months Ended</td><td>Nine Months Ended</td></tr>
      <tr><td>October 25,</td><td>October 26,</td><td>October 25,</td><td>October 26,</td></tr>
      <tr><td>2026</td><td>2025</td><td>2026</td><td>2025</td></tr>
      <tr><td>Revenue</td><td>$</td><td>115,844</td><td>$</td><td>57,006</td>
      <td>$</td><td>293,681</td><td>$</td><td>147,811</td></tr>
      <tr><td>Cost of revenue</td><td>29,168</td></tr></table>"""
    article = '<h3>'+title+'</h3><p>November 17, 2026</p>'+summary+guidance+statement

    def test_official_quarter_summary_income_and_outlook(self):
        self.assertEqual(r.nvda_facts(self.release, self.article, article=True), self.actual)
        for invalid in ('fourth quarter of fiscal 2026', 'first quarter of fiscal 2028'):
            html = self.article.replace('fourth quarter of fiscal 2027', invalid)
            self.assertEqual(r.nvda_facts(self.release, html, article=True), dict(revenueM=115844, yoyPct=103))
        for bad in ('130.0125 billion', '130 million', '130–135 billion'):
            html = self.article.replace('130.0 billion', bad)
            self.assertNotIn('outlookM', r.nvda_facts(self.release, html, article=True))

    def test_no_guess_from_rounded_or_conflicting_tables(self):
        for wrong in (self.article.replace('115,844', '116,844'), self.article.replace('103 %', '20 %'),
                      self.article.replace('57,006', '67,006'), self.article.replace('Q3 FY26', 'Q4 FY26'),
                      self.article.replace('Three Months', 'Six Months'), self.article.replace('In millions', 'In billions'),
                      self.article.replace('November 17', 'November 18'), self.article.replace('Third', 'Second'),
                      self.article.replace('Q3 Fiscal 2027', 'Q3 Fiscal 2028'), self.article+self.statement,
                      self.article.replace(self.statement, ''), '<script>'+self.article+'</script>'):
            self.assertIsNone(r.nvda_facts(self.release, wrong, article=True))

    def test_cache_validation_and_official_url_binding(self):
        def retain(row):
            old = dict(checked=AT, nvda=dict(sources={row['source']:dict(ok=True, at=AT)}, items=[row]))
            return r.nvda_merge(old, {}, AT)['items'][0]
        row = dict(self.release, facts=self.actual)
        self.assertEqual(retain(row), row)
        for bad in (dict(self.actual, revenueM=True), dict(self.actual, revenueM=0), dict(self.actual, yoyPct=10001),
                    dict(self.actual, outlookM=1.5), dict(self.actual, private='x'), {'revenueM':115844}):
            self.assertNotIn('facts', retain(dict(row, facts=bad)))
        for wrong in (item('blog', title=self.title), dict(self.release, iso=PUB),
                      dict(self.release, url=self.release['url']+'fake'),
                      dict(self.release, title=self.title+' Rumor')):
            self.assertNotIn('facts', retain(dict(wrong, facts=self.actual)))
            with patch.object(r, 'nvda_read') as read:
                r.nvda_enrich([wrong], r.nvda_merge({}, {}, AT))
                read.assert_not_called()

    def test_rss_first_then_bounded_official_fallback_and_cache(self):
        xml = rss(self.release, 'Tue, 17 Nov 2026 16:20:00 -0500')
        feed = xml.replace('</item>', '<description><![CDATA['+self.article+']]></description></item>')
        previous = r.nvda_merge({}, {}, AT)
        with patch.object(r, 'nvda_clock', return_value=AT), patch.object(r, 'nvda_read', return_value=feed) as read:
            _, rows = r.nvda_poll('nvidia', previous)
            self.assertEqual(rows, [dict(self.release, facts=self.actual)])
            read.assert_called_once_with(r.NVDA_SOURCES['nvidia'])
            read.side_effect = [xml, self.article]
            _, rows = r.nvda_poll('nvidia', previous)
            self.assertEqual(rows[0]['facts'], self.actual)
            self.assertEqual(read.call_args.args, (self.release['url'],))
            cached = r.nvda_merge({}, {'nvidia': (AT, rows)}, AT)
            read.side_effect = [xml]
            self.assertEqual(r.nvda_poll('nvidia', cached)[1], rows)
            read.side_effect = [xml, OSError('blocked')]
            self.assertEqual(r.nvda_poll('nvidia', previous)[1], [self.release])

    def test_q4_and_fiscal_selects_quarter_and_next_year(self):
        title = 'NVIDIA Announces Financial Results for Fourth Quarter and Fiscal 2026'
        # Synthetic publication time on the date of the Q4 FY26 announcement.
        row = item('nvidia', '2026/'+title.replace(' ', '-')+'/', title, '2026-02-25T21:30:00Z')
        html = f"""<h3>{title}</h3> February 25, 2026
            Q4 Fiscal 2026 Summary GAAP ($ in millions, except earnings per share)
            Q4 FY26 Q3 FY26 Q4 FY25 Q/Q Y/Y Revenue $68,127 $57,006 $39,331 20 % 73 % Gross margin
            Fiscal 2026 Summary GAAP ($ in millions, except earnings per share)
            FY26 FY25 Y/Y Revenue $215,938 $130,497 65 % Gross margin
            Outlook NVIDIA’s outlook for the first quarter of fiscal 2027 is as follows:
            Revenue is expected to be $78.0 billion, plus or minus 2%.
            NVIDIA CORPORATION CONDENSED CONSOLIDATED STATEMENTS OF INCOME
            (In millions, except per share data) (Unaudited) Three Months Ended Twelve Months Ended
            January 25, January 26, January 25, January 26, 2026 2025 2026 2025
            Revenue $ 68,127 $ 39,331 $ 215,938 $ 130,497 Cost of revenue $ 17,034"""
        facts = dict(revenueM=68127, yoyPct=73, outlookM=78000)
        self.assertEqual(r.nvda_facts(row, html, article=True), facts)
        self.assertEqual(r.nvda_item(**row, facts=facts), dict(row, facts=facts))
        for wrong in (html.replace('Three Months Ended', 'Year Ended'),
                      html.replace('Q4 Fiscal 2026 Summary', 'Fiscal 2026 Summary'),
                      html.replace('$ 68,127', '$ 215,938'), html.replace('73 %', '65 %')):
            self.assertIsNone(r.nvda_facts(row, wrong, article=True))

    def test_only_fourth_allows_and(self):
        for ordinal, month in zip(('First','Second','Third','Fourth'), (5,8,11,2)):
            for extra in ('', ' and'):
                title = f'NVIDIA Announces Financial Results for {ordinal} Quarter{extra} Fiscal 2027'
                year = 2027 if ordinal == 'Fourth' else 2026
                row = item('nvidia', f'{year}/'+title.replace(' ', '-')+'/', title,
                           f'{year}-{month:02}-17T21:00:00Z')
                allowed = not extra or ordinal=='Fourth'
                self.assertEqual('facts' in r.nvda_item(**row, facts=self.actual), allowed)
