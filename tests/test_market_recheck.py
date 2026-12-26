"""Public observation and early-close controls. All fixtures are offline."""
import datetime as dt
import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from feeds import market


class FredSeries(unittest.TestCase):
    def test_statistical_period_and_unit(self):
        for key,code,period,frequency,unit in [
                ('claims','ICSA','2026-12-19','周度','人'),
                ('retail','RSAFS','2026-11-01','月度','百万美元')]:
            with self.subTest(key=key), patch.object(market,'DAY',dt.date(2026,12,26)), patch.object(market,'START','2021-01-01'):
                self.assertEqual(market.sources()[key],('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code,360))
                raw=f'observation_date,{code}\n{period},123456\n'
                data=dict(market.parse(key,raw))[key]
                self.assertEqual(data['points'],[(period,123456)])
                self.assertEqual((data['asOf'],data['unit'],data['frequency']),(period,unit,frequency))
                self.assertEqual(data['url'],'https://fred.stlouisfed.org/series/'+code)
                self.assertTrue(data['source'].endswith('FRED '+code))
                for bad in [raw.replace(code,'OTHER'),raw+'2027-05-01,2\n',raw+f'{period},10\n',
                            raw.replace(period,'2026-12-08'),raw.replace('123456','NaN'),
                            raw.replace('123456','-1'),raw.replace('123456','1.2'),raw.replace('123456','.')]:
                    with self.assertRaises(ValueError):
                        list(market.parse(key,bad))

    def test_gap_is_not_zero_and_bad_input_cannot_overwrite_last_success(self):
        raw=b'observation_date,ICSA\n2026-12-05,101\n2026-12-12,.\n2026-12-19,201\n'
        with TemporaryDirectory() as tmp, patch.object(market,'RAW',Path(tmp)), \
                patch.object(market,'DAY',dt.date(2026,12,26)), patch.object(market,'START','2021-01-01'):
            source=market.sources()['claims']
            with patch.object(market,'urlopen',return_value=io.BytesIO(raw)) as read:
                ok=market.fetch('claims',source,False,True)
            self.assertEqual(read.call_args.args[0].get_header('Accept'),'text/csv')
            self.assertEqual(ok[2],'')
            self.assertEqual(dict(ok[1])['claims']['points'],[('2026-12-05',101),('2026-12-19',201)])
            with patch.object(market,'urlopen',return_value=io.BytesIO(raw.replace(b'ICSA',b'ICNSA'))):
                fail=market.fetch('claims',source,False,True)
            self.assertEqual(ok[1],fail[1])
            self.assertIn('刷新失败',fail[2])
            self.assertEqual((Path(tmp)/'claims').read_bytes(),raw)


class EarlyClose(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,12,26,4,tzinfo=market.UTC)
        for field,value in [('NOW',self.now),('DAY',self.now.date()),('START','2021-01-01')]:
            p=patch.object(market,field,value)
            p.start()
            self.addCleanup(p.stop)
        self.days=[dt.date(2026,12,24)-dt.timedelta(days=n) for n in range(1700,-1,-1)]
        self.days=[d for d in self.days if d.weekday()<5]

    def payload(self,key):
        close=dt.datetime(2026,12,24,18,41,6,tzinfo=market.UTC)
        return {'meta':{'symbol':market.Y[key][0],'instrumentType':'INDEX','currency':'USD',
                        'exchangeTimezoneName':'America/New_York','dataGranularity':'1d',
                        'regularMarketTime':int(close.timestamp())},
                'timestamp':[int(dt.datetime.combine(d,dt.time(14,30),market.UTC).timestamp()) for d in self.days],
                'indicators':{'quote':[{'close':[100+n for n in range(len(self.days))]}]}}

    def parse(self,key,payload):
        return dict(market.parse(key,json.dumps({'chart':{'result':[payload]}})))[key]

    def run_case(self,key='spx',err='',at=None,old_patch=None,new_patch=None,batch='2026-12-26T03:38:17Z'):
        source=self.parse(key,self.payload(key))
        old={**source,'cached':True,'asOf':'2026-12-24T21:00:00Z','retrievedAt':'2026-12-25T08:24:43Z',
             **(old_patch or {})}
        run=(key,[(key,{**source,**(new_patch or {})})],err,at or market.stamp(self.now))
        return market.assemble([run],{'series':{key:old},'asOf':batch})['series'][key]

    def test_identical_early_close_keeps_the_new_provider_clock(self):
        for key in ('spx','dow'):
            result=self.run_case(key)
            self.assertNotIn('cached',result)
            self.assertEqual(result['asOf'],'2026-12-24T18:41:06Z')
            self.assertEqual(result['retrievedAt'],market.stamp(self.now))
            self.assertIn('提前收盘',result['delay'])

    def test_never_rehabilitate_bad_clock_gaps_revisions_or_failed_fetches(self):
        rows=self.parse('spx',self.payload('spx'))['points']
        for change in [dict(err='failed'),dict(at='2026-12-26T03:50:15Z'),
                       dict(batch='2026-12-26T04:00:01Z'),dict(batch='2026-12-23T03:38:17Z'),
                       dict(old_patch={'retrievedAt':'2026-12-24T20:00:00Z'}),
                       dict(old_patch={'source':'different'}),dict(old_patch={'frequency':'分钟'}),
                       dict(new_patch={'asOf':'2026-12-24T17:59:59Z'}),
                       dict(new_patch={'asOf':'2026-12-23T21:00:00Z'}),
                       dict(new_patch={'asOf':'2026-12-24T18:73:00Z'}),
                       dict(new_patch={'points':rows[:3]+rows[4:]}),
                       dict(new_patch={'points':rows[1:]}),dict(new_patch={'points':rows[:-1]}),
                       dict(new_patch={'points':rows[:-1]+[(rows[-1][0],1)]}),
                       dict(new_patch={'points':[(rows[0][0],1)]+rows[1:]}),
                       dict(old_patch={'asOf':'2026-12-23T21:00:00Z'},new_patch={'asOf':'2026-12-23T18:41:06Z'})]:
            self.assertTrue(self.run_case(**change)['cached'])

    def test_index_metadata_and_missing_yahoo_rows(self):
        for field,val in [('symbol','^BAD'),('dataGranularity','1m'),('exchangeTimezoneName','UTC'),
                          ('currency','GBP'),('instrumentType','ETF')]:
            obj=self.payload('spx')
            obj['meta'][field]=val
            with self.assertRaises(ValueError):
                self.parse('spx',obj)
        obj=self.payload('spx')
        obj['indicators']['quote'][0]['close'][100]=None
        with self.assertRaises(ValueError):
            self.parse('spx',obj)
