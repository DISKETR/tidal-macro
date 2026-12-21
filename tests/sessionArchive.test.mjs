import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

// The production exporter is Python. Exercise its real functions offline,
// including the same field checks used for a resumed Mac collection.
const script=fileURLToPath(new URL('../scripts/sessionArchive.py',import.meta.url))
function run(name,body){
  test(name,()=>execFileSync('python3',['-IB','-c',`
import datetime as dt, hashlib, json, runpy, sys, tempfile, unittest
from pathlib import Path
globals().update(runpy.run_path(sys.argv[1]))
reject = unittest.TestCase().assertRaises(ValueError)
def rows(times, symbol='AAPL'):
    data = {s: [] for s in SYMBOLS}
    data[symbol] = [[t + ':00Z', 101, 103, 99, 102, 5] for t in times]
    return data
${body}`,script],{stdio:'pipe'}))
}

run('resumes only missing date ranges and enforces the NY exchange delay',`
assert len(list(months('2026-12-18'))) == 61
assert len(list(months('2027-01-04'))) == 62
assert quarter('2021-12-01') == '2021-10'
assert quarter('2027-01-04') == '2027-01'
for last,hour in [('2026-12-18',20),('2026-12-24',17)]:
    now = dt.datetime.combine(dt.date.fromisoformat(last),dt.time(hour,16),feed.NY)
    check_cutoff(last,now)
    with unittest.TestCase().assertRaises(ValueError):
        check_cutoff(last,now-dt.timedelta(seconds=1))
with reject:
    check_cutoff('2026-12-19',now)
`)

run('ET midnight, prior Sunday, DST, month boundaries, zero volume and early closes',`
p = project(rows(['2026-03-09T00:00','2026-03-09T07:55','2026-03-09T08:00']),
    'boats','2026-03-01','2026-03-31')['AAPL']
assert [b[0] for b in p['2026-03-09']] == [0,475]
p = project(rows(['2026-11-02T00:55','2026-11-02T01:00','2026-11-02T08:55']),
    'boats','2026-11-01','2026-11-30')['AAPL']
assert [b[0] for b in p['2026-11-02']] == [0,475]
src = rows(['2026-11-27T01:00','2026-11-27T09:00','2026-11-27T09:05','2026-11-27T21:55',
            '2026-11-27T22:00','2026-11-28T15:00','2026-12-01T00:55'])
src['AAPL'][2][-1] = 0
p = project(src,'sip','2026-11-01','2026-11-30')['AAPL']
assert [b[0] for b in p['2026-11-27']] == [480,1255]
assert p['2026-11-30'][0][0] == 1435
assert list(p) == ['2026-11-27','2026-11-30']
assert not project(rows(['2026-12-01T00:55']),'sip','2026-12-01','2026-12-18')['AAPL']
`)

run('no superseded listings, duplicate records, malformed OHLCV, unrelated or private fields',`
for s in LISTED:
    assert not project(rows(['2022-03-01T15:00'],s),'sip','2022-03-01','2022-03-31')[s]
for edit in [lambda b:b.append('private'),lambda b:b.pop(),lambda b:b.__setitem__(1,104),
             lambda b:b.__setitem__(3,float('nan')),lambda b:b.__setitem__(5,True),
             lambda b:b.__setitem__(0,'2026-12-18T14:01:00Z')]:
    data = rows(['2026-12-18T14:00'])
    edit(data['AAPL'][0])
    with unittest.TestCase().assertRaises(ValueError):
        project(data,'sip','2026-12-01','2026-12-18')
with reject:
    project(rows(['2026-12-18T14:00']*2),'sip','2026-12-01','2026-12-18')
`)

run('cursor required to finish and provider responses are strictly projected',`
def page(token):
    return dict(bars={'AAPL':[dict(t='2026-12-18T14:00:00Z',o=10,h=11,l=9,c=10,v=1,n=1,vw=10)]},
                next_page_token=token)
def collect_calls(fn):
    return collect(fn,'sip','2026-12-01','2026-12-18')
def get(kind,**kw):
    assert kind == 'bars' and kw['timeframe'] == '5Min' and kw['feed'] == 'sip'
    return dict(bars={},next_page_token=None) if kw.get('page_token') == 'abc' else page('abc')
assert collect_calls(get)['AAPL'] == [['2026-12-18T14:00:00Z',10,11,9,10,1]]
bad = page(None)
bad['bars']['AAPL'][0]['secret'] = True
for result in [bad,page('loop'),dict(page(None),isPartial=True),dict(bars={'OTHER':[]},next_page_token=None)]:
    with unittest.TestCase().assertRaises(ValueError):
        collect_calls(lambda *a,**kw:result)
`)

run('archive binds file bytes to manifest, separates absent and empty night, and rejects swapped caches',`
with tempfile.TemporaryDirectory() as root:
    stage = Path(root)
    day = '2026-12-18'
    for source,times in [('boats',[]),('sip',[day+'T09:00'])]:
        save_cache(stage,source,day,day,rows(times))
    group = batch(stage,day,day)
    assert group['AAPL'][0]['overnight'] == []
    dest = {'AAPL':dict(daily=[],quarters=[])}
    write_quarter(stage,dest,'2026-10',group)
    digest = hashlib.sha256((stage/'AAPL.2026-10.json').read_bytes()).hexdigest()
    assert dest['AAPL']['quarters'] == [['2026-10',digest]]
    assert dest['AAPL']['daily'] == [[day,101,103,99,102,5,0]]
    cache_file(stage,'sip',day,day).write_bytes(cache_file(stage,'boats',day,day).read_bytes())
    with reject:
        batch(stage,day,day)
    old = '2021-12-01'
    save_cache(stage,'sip',old,old,rows([old+'T09:00']))
    assert batch(stage,old,old)['AAPL'][0]['overnight'] is None
    save_cache(stage,'sip',old,old,rows([]))
    with unittest.TestCase().assertRaises(ValueError):
        batch(stage,old,old)
`)

run('offline five-year export covers all symbols, clips legacy tickers and binds 21 quarters',`
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    last = '2026-12-18'
    for start,end in months(last):
        data = rows([])
        day = dt.date.fromisoformat(start)
        while str(day) <= end:
            if listed(day):
                for items in data.values():
                    items.append([str(day)+'T15:00:00Z',102,105,101,104,4])
            day += DAY
        save_cache(root,'sip',start,end,data)
        if 'boats' in sources(start):
            night = {s:[[row[0][:10]+'T02:00:00Z',100,103,99,102,5] for row in bars if row[0][:10]>=BOATS]
                     for s,bars in data.items()}
            save_cache(root,'boats',start,end,night)
    export(root,root/'public',last)
    documents = list((root/'public').glob('*.json'))
    for symbol in SYMBOLS:
        m = archive.read(root/'public'/(symbol+'.json'))
        assert m['first'] == LISTED.get(symbol,FIRST)
        assert m['overnightFrom'] == max(BOATS,m['first'])
        assert m['daily'][-1] == [last,100,105,99,104,9,1]
        assert m['quarters'] == sorted(m['quarters'],reverse=True)
        assert m['quarters'][0][0] == '2026-10'
        if symbol == 'AAPL':
            assert len(m['quarters']) == 21 and m['daily'][0] == [FIRST,102,105,101,104,4,0]
        for key,digest in m['quarters']:
            payload = (root/'public'/(symbol+'.'+key+'.json')).read_bytes()
            assert hashlib.sha256(payload).hexdigest() == digest
            assert all(day['tradeDate'] >= m['first'] for day in json.loads(payload)['days'])
    with reject:
        export(root,root/'public',last)
`)
