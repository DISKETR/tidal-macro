#!/usr/bin/env python3
"""Refresh public research series without credentials. Python 3.9+, standard library.

Dates are provider observation days, not publication vintages. The latest revised
history should never be used for a point-in-time backtest. A partial outage only
marks failed feeds and preserves each series' last valid history and timestamp.
"""
import argparse, csv, datetime as dt, gzip, io, json, math, os, re, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen

BASE = Path(__file__).resolve().parent
OUT = BASE.parent / 'public' / 'store' / 'market.json'
RAW = BASE / 'cache'
UTC = dt.timezone.utc
NOW = dt.datetime.now(UTC)
DAY = NOW.date()
START = dt.date(DAY.year - 5, 1, 1).isoformat()
# The stock directory's other US listings. Daily research series only.
SECTOR_STOCKS = {
    'aapl': '苹果', 'spcx': 'SpaceX', 'goog': 'Alphabet', 'intc': '英特尔', 'cohr': 'Coherent',
    'tsm': '台积电 ADS', 'skhy': 'SK 海力士 ADS', 'nok': '诺基亚 ADS', 'amzn': '亚马逊',
    'pltr': 'Palantir', 'amd': '超威半导体', 'asts': 'AST SpaceMobile', 'crcl': 'Circle',
    'orcl': '甲骨文', 'soxl': '半导体 3 倍日目标 ETF', 'ram': 'DRAM 2 倍日目标 ETF',
    'smci': '超微电脑', 'frvo': 'Fervo Energy', 'tem': 'Tempus AI', 'tsla': '特斯拉',
    'mrvl': 'Marvell', 'avgo': '博通', 'meta': 'Meta', 'crwv': 'CoreWeave', 'ant': 'Anthropic',
}
STOCK_KEYS = SECTOR_STOCKS.keys() | {'mu', 'sndk', 'soxx', 'qqq', 'nvda', 'tech', 'mstr', 'ibit'}
US_INDICES = {'spx','dow'}
OVERVIEW_OHLC = {
    'nasdaq': ('INDEX', 'America/New_York'), 'spx': ('INDEX', 'America/New_York'),
    'usd': ('INDEX', 'America/New_York'), 'vix': ('INDEX', 'America/Chicago'),
    'gold': ('FUTURE', 'America/New_York'), 'oil': ('FUTURE', 'America/New_York'),
}
DAILY_CLOCK = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]'
                         r'(?::[0-5][0-9](?:\.[0-9]{1,6})?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])')
EARLY_NOTE = '提前收盘日，源端时刻回调。已核实收盘后同日同价及重叠历史，保留本次真实源戳'
# NYSE and Nasdaq 13:00 ET closes, all in standard time. Keep the explicit
# dates in sync with ui/freshness.js. https://www.nyse.com/trade/hours-calendars
EARLY_CLOSE = {'2026-11-27','2026-12-24','2027-11-26'}
# First dates for the current securities, excluding pre-separation SNDK
# when-issued quotes and prior issuers using the same tickers (SPCX, RAM).
LISTED_FROM = {
    'sndk': '2025-02-24', 'ibit': '2024-01-11', 'spcx': '2026-06-12', 'ram': '2026-06-24',
    'ant': '2026-11-19', 'crcl': '2025-06-05', 'crwv': '2025-03-28', 'frvo': '2026-05-13',
    'skhy': '2026-07-10', 'tem': '2024-06-14',
}
Y = {
    "zqg27": ("ZQG27.CBT", "2027 年 2 月联邦基金期货", "报价"),
    "btc": ("BTC-USD", "比特币", "USD"), "eth": ("ETH-USD", "以太坊", "USD"),
    "nasdaq": ("^IXIC", "纳斯达克综合", "点"), "spx": ("^GSPC", "标普 500", "点"),
    "dow": ("^DJI", "道琼斯工业", "点"), "vix": ("^VIX", "VIX", "点"),
    "usd": ("DX-Y.NYB", "美元指数 DXY", "点"),
    "usdjpy": ("JPY=X", "美元兑日元", "JPY"), "usdcny": ("CNY=X", "美元兑人民币", "CNY"),
    "gold": ("GC=F", "黄金期货", "USD/盎司"), "silver": ("SI=F", "白银期货", "USD/盎司"),
    "oil": ("CL=F", "WTI 原油期货", "USD/桶"), "brent": ("BZ=F", "布伦特期货", "USD/桶"),
    "copper": ("HG=F", "铜期货", "USD/磅"), "qqq": ("QQQ", "纳指 100 ETF", "USD"),
    "mu": ("MU", "美光科技 MU", "USD"), "sndk": ("SNDK", "闪迪 SNDK", "USD"),
    "soxx": ("SOXX", "iShares 半导体 ETF SOXX", "USD"),
    "tech": ("XLK", "科技板块 ETF", "USD"), "nvda": ("NVDA", "英伟达", "USD"),
    "mstr": ("MSTR", "Strategy", "USD"), "ibit": ("IBIT", "IBIT 份额价格", "USD"),
    **{k: (k.upper(), title+' '+k.upper(), 'USD') for k, title in SECTOR_STOCKS.items()},
}
BLS = {
    "cpi": ("CUUR0000SA0", "CPI 同比"), "corecpi": ("CUUR0000SA0L1E", "核心 CPI 同比"),
    "ppi": ("WPUFD4", "最终需求 PPI 同比"), "unemployment": ("LNS14000000", "美国失业率"),
    "jobs": ("CES0000000001", "非农新增就业"), "jolts": ("JTS000000000000000JOL", "职位空缺")
}
# Original levels, not the announcement-day vintage or rates of change.
PCE_NOTE = '月初代表统计月。季调价格指数水平，非公告日或环比、同比增速，含后续修订'
BEA_LEVELS = {'pce', 'corepce', 'gdp'}
FRED = {
    'claims': ('ICSA', '初请失业金人数（季调）', '人', '美国劳工部', '周度',
               '按周六结束的统计周，非公告日。季调人数，含后续修订'),
    'retail': ('RSAFS', '零售及餐饮销售额（季调）', '百万美元', '美国人口普查局', '月度',
               '月初代表统计月。季调名义销售额，未剔除价格变化，含后续修订'),
    'pce': ('PCEPI', '个人消费支出价格指数（季调）', '指数（2017=100）', '美国经济分析局', '月度', PCE_NOTE),
    'corepce': ('PCEPILFE', '核心个人消费支出价格指数（季调）', '指数（2017=100）', '美国经济分析局', '月度', PCE_NOTE),
    'gdp': ('GDPC1', '实际 GDP（季调年率）', '十亿链式2017年美元', '美国经济分析局', '季度',
            '季初代表统计季。实际 GDP 季调年率水平，非公告日或季环比折年增速，含后续修订'),
}
FED = 'https://www.federalreserve.gov/'
NY = 'https://markets.newyorkfed.org/api/'
TREAS = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/'
OKX = 'https://www.okx.com/api/v5/'
CM = 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics='
H41 = 'https://www.federalreserve.gov/releases/h41/current/'
CMURL = 'https://docs.coinmetrics.io/asset-metrics'
BN, MM = '十亿美元', '百万美元'


def stamp(d):
    return d.astimezone(UTC).isoformat(timespec='seconds').replace('+00:00', 'Z')


def epoch(t):
    t = int(t)
    return dt.datetime.fromtimestamp(t / 1000 if t >= 100000000000 else t, UTC)


def iso(t):
    return epoch(t).date().isoformat()


def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
    if path==OUT: os.chmod(f.name,0o644)
    if path==RAW/'fwpage':
        # Replaying this file must reproduce the original retrieval clock.
        os.utime(f.name,(NOW.timestamp(),NOW.timestamp()))
    os.replace(f.name, path)


def fred_csv(code):
    return 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='+code


def daily_url(symbol):
    return 'https://query1.finance.yahoo.com/v8/finance/chart/'+quote(symbol,safe='=')+'?interval=1d&range=5y'


def sources():
    """Map cache keys to URL and minimum fetch interval, in minutes."""
    start = f'{DAY.year-5}-01-01'
    span = f'?startDate={start}&endDate={DAY}'
    ddp = FED+'datadownload/Output.aspx?rel={}&series={}&lastobs=&from=&to=&filetype=csv&label=include&layout=seriescolumn&type=package'
    end = int(NOW.timestamp()*1000)
    dayms = 86400000
    urls = {
        'globalm2b': ('https://www.metricsmonster.com/data/global-m2-money-supply', 720),
        'fwpage': (WATCH_META['url'], 360),
        'h41': (ddp.format('H41','ccfdc0c8cb86be87af324da79a6f8826'), 240),
        'h6': (ddp.format('H6','798e2796917702a5f8423426ba7e6b42'), 720),
        'fedrrp': (NY+'rp/reverserepo/propositions/search.json'+span, 120),
        'fedrate': (NY+'rates/unsecured/effr/search.json'+span, 120),
        'fear': ('https://api.alternative.me/fng/?limit=0', 360),
        'stable': ('https://stablecoins.llama.fi/stablecoincharts/all', 240),
        'etfTftc': (TFTC+'/data.json', 60),
        'etfnew': ('https://bitcoinalmanack.com/api/etf-flows', 60),
        'ms2': ('https://bitbo.io/treasuries/microstrategy/', 720),
        'dvol': ('https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC'
                 f'&start_timestamp={end-999*dayms}&end_timestamp={end}&resolution=1D', 60),
        'okxoi': (OKX+'rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1D', 60),
        'okxl': (OKX+'rubik/stat/contracts/long-short-account-ratio?ccy=BTC&period=1D', 60),
        'okxf': (OKX+'public/funding-rate-history?instId=BTC-USDT-SWAP&limit=100', 60),
        'liq3': ('https://www.coinglass.com/currencies/BTC', 15),
    }
    for k,metrics in [('ddpcm','CapMVRVCur,AdrActCnt,SplyCur,SplyExNtv'),
                      ('ddpcm2','FlowInExNtv,FlowOutExNtv,HashRate,IssTotNtv,TxCnt,FeeTotNtv')]:
        urls[k] = (CM+metrics+f'&frequency=1d&start_time={start}&page_size=4000', 360)
    for k,(code,_) in BLS.items():
        urls[k] = ('https://api.bls.gov/publicAPI/v1/timeseries/data/'+code, 1440)
    # Keep the original fetch queue first. Refresh the extra daily series
    # more often around the US close (20 or 21 UTC) than during the day.
    stock_urls = {}
    ttl = 30 if NOW.weekday() < 5 and 20 <= NOW.hour < 23 else 360
    for k,(symbol,_,_) in Y.items():
        url = daily_url(symbol)
        if k in SECTOR_STOCKS:
            stock_urls[k] = (url, ttl)
        else:
            urls['us' if k=='usd' else k] = (url, 15)
    for y in range(DAY.year-5,DAY.year+1):
        for prefix,extra in [('treas',''), ('real','real_')]:
            name = 'daily_treasury_'+extra+'yield_curve'
            urls[prefix+str(y)] = (TREAS+f'daily-treasury-rates.csv/{y}/all?type={name}'
                                   f'&field_tdr_date_value={y}&page&_format=csv',120 if y==DAY.year else 43200)
    for k,(code,*_) in FRED.items():
        urls[k] = (fred_csv(code), 360)
    urls.update(stock_urls)
    return urls


def series(key, title, unit, src, url, frequency, delay, pairs, asof=None):
    clean = {}
    for date,v in pairs:
        if v is None or v=='' or date < START or date > DAY.isoformat():
            continue
        dt.date.fromisoformat(date)
        v = float(v)
        if math.isfinite(v):
            clean[date] = round(v,8)
    if not clean:
        raise ValueError('没有有效观测 '+key)
    return key, dict(name=title, unit=unit, source=src, url=url, frequency=frequency, delay=delay,
                     points=sorted(clean.items()), asOf=asof or max(clean))


def bea_level(key, rows, day):
    """FRED dates label a completed period, not its announcement or vintage."""
    code,title,unit,agency,frequency,note=FRED[key]
    step=3 if key=='gdp' else 1
    current=day.replace(month=day.month-(day.month-1)%step,day=1)
    pairs=[]
    prior=''
    for date,value in rows:
        period=dt.date.fromisoformat(date)
        if (period.isoformat()!=date or date<=prior or period>=current or
                period.day!=1 or (period.month-1)%step):
            raise ValueError('FRED 统计期未结束、错位或重复')
        prior=date
        if value in ('','.'):
            continue
        if not re.fullmatch(r'(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,3})?',value) or float(value)<=0:
            raise ValueError('FRED 水平读数无效')
        pairs.append((date,value))
    return series(key,title,unit,agency+' · FRED '+code,
                  'https://fred.stlouisfed.org/series/'+code,frequency,note,pairs)


TFTC = 'https://www.tftc.io/bitcoin-etf-flows'
TFTC_FUNDS = set('IBIT FBTC BITB BTCO EZBC BRRR HODL BTCW MSBT GBTC BTC'.split())
# Same verified NYSE exceptions as ui/stockResearch/usTradingDates.js.
TFTC_CLOSED = set("""
2026-11-26 2026-12-25
2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24
2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19 2028-07-04 2028-09-04 2028-11-23 2028-12-25
""".split())


def unique_fields(fields):
    obj=dict(fields)
    if len(obj)!=len(fields):
        raise ValueError('重复字段')
    return obj


def tftc_series(points,through,at):
    first=(dt.date.fromisoformat(through)-dt.timedelta(days=29)).isoformat()
    if not points or points[-1][0]!=through or through+'T22:00:00Z'>at or at>stamp(NOW):
        raise ValueError('TFTC 截止时间异常')
    prior=''
    for date,value in points:
        day=dt.date.fromisoformat(date)
        if (not '2026-11-25'<=date<='2028-12-31' or day.isoformat()!=date or
                date<first or date<=prior or day.weekday()>4 or date in TFTC_CLOSED or
                type(value) not in (int,float) or not abs(value)<1000000 or round(value,1)!=value):
            raise ValueError('TFTC 交易日或合计异常')
        prior=date
    return series('etfTftc','美国现货 BTC ETF 净流量（TFTC 对照）','百万美元',
                  'The Commoner Bitcoin ETF Tracker by TFTC · Data provided by SoSoValue',
                  TFTC,'美股交易日','TFTC 合计 · CC BY 4.0 · 截取近期交易日，美元换算为百万美元并四舍五入，可能修订，不计入归因',
                  points)


def tftc_totals(raw):
    # Only the calculated totals are licensed. Never cache the breakdown.
    doc=json.loads(raw,parse_float=Decimal,parse_int=Decimal,object_pairs_hook=unique_fields)
    # The verified feed carries no batch status. Fail closed on new fields
    # (including estimated, partial or preliminary flags) before caching.
    if doc.keys()-{'attribution','dataProvider','dataUrl','dateModified','days','description',
                   'latestUrl','license','licenseNote','methodologyUrl','name','sources','sponsor',
                   'totalDefinition','trackerName','units','updatedThrough','url'}:
        raise ValueError('TFTC 批次状态或字段未经核验')
    through=doc['updatedThrough']
    if (doc['units']!='USD' or doc['dataUrl']!=TFTC+'/data.json' or
            doc['license']!='https://creativecommons.org/licenses/by/4.0/' or
            not doc['licenseNote'].startswith("CC BY 4.0 covers TFTC's own work: the calculated Totals,") or
            doc['trackerName']!='The Commoner Bitcoin ETF Tracker' or
            doc['dataProvider']['credit']!='Data provided by SoSoValue' or
            not doc['totalDefinition'].startswith('netFlowUsd sums the listed perEtfUsd funds;') or
            doc['dateModified']!=through+'T22:00:00Z' or doc['days'][-1]['date']!=through):
        raise ValueError('TFTC 数据口径异常')
    first=dt.date.fromisoformat(through)-dt.timedelta(days=29)
    prior=''
    points=[]
    for row in doc['days']:
        date=row['date']
        day=dt.date.fromisoformat(date)
        if date!=day.isoformat() or date<=prior:
            raise ValueError('TFTC 日期异常')
        prior=date
        if day<first:
            continue
        funds=row['perEtfUsd']
        expected=TFTC_FUNDS|{'TBIT' if date>='2026-12-14' else 'ARKB'}
        if (set(row)!={'date','netFlowUsd','vendorNetFlowUsd','totalNetAssetsUsd','btcCloseUsd','perEtfUsd'}
                or not isinstance(funds,dict) or funds.keys()!=expected):
            raise ValueError('TFTC 分项不完整')
        total=row['netFlowUsd']
        vendor=row['vendorNetFlowUsd']
        for v in [total,vendor,*funds.values()]:
            if (type(v) is not Decimal or not v.is_finite() or
                    not -12<=v.as_tuple().exponent<=12 or abs(v)>=10**12):
                raise ValueError('TFTC 金额异常')
        # Vendor is only a veto, never a substitute for a computed total.
        if abs(sum(funds.values())-total)>Decimal('.01') or abs(vendor-total)>Decimal('.01'):
            raise ValueError('TFTC 合计不符')
        amount=(total/1000000).quantize(Decimal('.1'),rounding=ROUND_HALF_UP)
        if total and not amount:
            raise ValueError('TFTC 非零合计精度不足')
        points.append((date,float(amount)))
    return tftc_series(points,through,stamp(NOW))


def tftc_cache(item):
    at=item['retrievedAt']
    if (set(item)!={'points','retrievedAt'} or
            stamp(dt.datetime.strptime(at,'%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=UTC))!=at):
        raise ValueError('TFTC 缓存异常')
    points=item['points']
    return tftc_series(points,points[-1][0],at),at


WATCH_META = dict(source='CME FedWatch 经 Flash-Filling 同步',
                  url='https://www.flash-filling.com/fedwatch',frequency='交易日',
                  delay='第三方约每 12 小时同步。各场均相对交易日利率，期货定价并非政策承诺')


def watch_day(date):
    if not isinstance(date,str):
        return False
    try:
        day=dt.date.fromisoformat(date)
    except ValueError:
        return False
    return day.isoformat()==date and day.weekday()<5


def watch_base(band):
    if not band or len(band)!=3:
        return None
    _,high,low=band
    if (any(type(x) not in (int,float) or not abs(x)<2**53/100 for x in (low,high))
            or abs(high-low-.25)>1e-8 or abs(low*100-round(low*100))>1e-8):
        return None
    base=round(low*100)
    return base if -2**53<base<2**53-25 else None


def watch_choice(meeting,row,base,*,published=False):
    maximum=100 if published else 1
    raw=row and row.get('dist')
    if not isinstance(raw,list) or not 1<=len(raw)<=64:
        return None
    if any(not isinstance(pair,list) or len(pair)!=2 or type(pair[0]) is not int or
           not -2**53<pair[0]<2**53-25 or (pair[0]-base)%25 or
           type(pair[1]) not in (int,float) or not 0<=pair[1]<=maximum for pair in raw):
        return None
    dist=sorted(raw) if published else sorted([[x,round(p*100,4)] for x,p in raw])
    if len(dict(dist))!=len(dist):
        return None
    totals=(sum(p for x,p in dist if x<base),dict(dist).get(base,0),sum(p for x,p in dist if x>base))
    summary=[round(v,2) for v in totals]
    # Check both published precisions. Never clamp an out-of-range category
    # or renormalize the distribution to make a meeting pass.
    if (abs(sum(totals)-100)>.1000000001 or abs(sum(summary)-100)>.1000000001 or
            any(not 0<=v<=100 or abs(v-t)>.00500001 for v,t in zip(summary,totals))):
        return None
    return dict(meeting=meeting,dist=dist,cut=summary[0],hold=summary[1],hike=summary[2])


def watch_index(pairs):
    # Conflicting observations have no preferred winner, even if one is valid.
    index={}
    for date,row in pairs:
        if isinstance(date,str):
            index[date]=None if date in index else row
    return index


def watch_history(dates,trade,bands,sessions):
    # Target history includes weekends. Join explicit trade dates to their
    # own policy band and US meeting, never by position or a nearby date.
    if not isinstance(dates,list):
        return []
    calendar=watch_index((d,d) for d in dates)
    valid=sorted(d for d in calendar if d<trade and watch_day(d))
    history=[]
    # Apply the cap before dropping gaps so a missing day can't pull in day 31.
    for date in valid[-30:]:
        base=watch_base(bands.get(date))
        if not calendar[date] or base is None:
            continue
        meetings=[]
        for meeting,rows in sessions.items():
            choice=watch_choice(meeting,rows.get(date),base)
            if choice:
                meetings.append(choice)
        if meetings:
            history.append(dict(date=date,base=base,meetings=meetings))
    return history


def valid_candle(o,h,l,c):
    return (all(type(v) in (int,float) and 0<v<=1_000_000_000 for v in (o,h,l,c))
            and l<=min(o,c)<=max(o,c)<=h)


def daily_note(symbol):
    return ('近月连续期货，可能有换月跳空与延迟' if symbol.endswith('=F') else
            '最新日线可能未收盘，实际延迟由交易所决定')


def daily_clock(text):
    if not isinstance(text,str) or not DAILY_CLOCK.fullmatch(text):
        raise ValueError('日线时刻无效')
    return dt.datetime.fromisoformat(text.replace('Z','+00:00')).astimezone(UTC)


def publishable_ohlc(key,item,batch):
    """The optional layer must survive the final merge and the public daily gate."""
    if key not in OVERVIEW_OHLC or 'derived' in item or type(item.get('cached',False)) is not bool:
        return False
    symbol,name,unit=Y[key]
    if (item.get('name')!=name or item.get('unit')!=unit or item.get('frequency')!='日线' or
            item.get('source')!='Yahoo Finance · '+symbol or
            item.get('url')!='https://finance.yahoo.com/quote/'+quote(symbol,safe='=')+'/'):
        return False
    def price(v):
        return type(v) in (int,float) and 0<v<=1_000_000_000 and round(v,8)==v
    try:
        at=item['asOf']
        collected=daily_clock(item['retrievedAt'])
        if collected>daily_clock(batch) or not isinstance(at,str):
            return False
        if item.get('delay')==EARLY_NOTE:
            if (key!='spx' or item.get('cached') or item['retrievedAt']!=batch or
                    at[:10] not in EARLY_CLOSE or not re.fullmatch(r'T(18|19|20):[0-5][0-9]:[0-5][0-9]Z',at[10:])):
                return False
        elif item.get('delay')!=daily_note(symbol):
            return False
        if len(at)==10:
            origin=dt.date.fromisoformat(at)
            if origin.isoformat()!=at or origin>collected.date():
                return False
        else:
            source=daily_clock(at)
            if source>collected:
                return False
            origin=source.date()
        closes={}
        prior=''
        for row in item['points']:
            if not isinstance(row,(list,tuple)) or len(row)!=2:
                return False
            date,value=row
            if date<=prior or dt.date.fromisoformat(date).isoformat()!=date or not price(value):
                return False
            closes[date]=value
            prior=date
        bars=item['ohlc']
        if prior!=origin.isoformat() or not isinstance(bars,list) or not 1<=len(bars)<=1400:
            return False
        prior=''
        for bar in bars:
            if not isinstance(bar,list) or len(bar)!=5:
                return False
            date,o,h,l,c=bar
            if (date<=prior or not all(map(price,bar[1:])) or not valid_candle(o,h,l,c)
                    or closes.get(date)!=c):
                return False
            prior=date
        return True
    except (KeyError,ValueError,OverflowError,TypeError):
        return False


def overview_ohlc(sym,chart,item):
    """Use one original quote vector. Never zip against filtered close points."""
    if sym not in OVERVIEW_OHLC or chart.get('error') is not None or len(chart['result'])!=1:
        return []
    r=chart['result'][0]
    meta=r['meta']
    kind,zone=OVERVIEW_OHLC[sym]
    if (meta['symbol']!=Y[sym][0] or meta.get('currency')!='USD' or
            type(meta.get('regularMarketTime')) is not int or
            meta.get('dataGranularity')!='1d' or meta.get('instrumentType')!=kind or
            meta.get('exchangeTimezoneName')!=zone):
        return []
    times=r['timestamp']
    quotes=r['indicators']['quote']
    if not isinstance(times,list) or not isinstance(quotes,list) or len(quotes)!=1:
        return []
    vectors=[quotes[0].get(k) for k in ('open','high','low','close')]
    if not all(isinstance(v,list) and len(v)==len(times) for v in vectors):
        return []
    closes=dict(item['points'])
    rows=[]
    previous=''
    for t,values in zip(times,zip(*vectors)):
        # Chart timestamps are Unix seconds. Null closes still occupy a slot.
        if type(t) is not int or not 0<t<10_000_000_000:
            return []
        day=iso(t)
        if day<=previous:
            return []
        previous=day
        if day not in closes or not valid_candle(*values):
            continue
        prices=[round(float(v),8) for v in values]
        if valid_candle(*prices) and prices[3]==closes[day]:
            rows.append([day,*prices])
    return rows[-1400:]


def parse(key, raw, *, collected=None):
    """Parse a single response independently. Unexpected schemas fail closed."""
    def obj():
        return json.loads(raw)
    sym = 'usd' if key=='us' else key
    if key=='etfTftc':
        yield tftc_totals(raw)
    elif sym in Y:
        symbol,title,unit = Y[sym]
        # Preserve the legacy close parser's last-key semantics. Ambiguous
        # duplicate keys must not authorize a new four-price observation.
        ambiguous=False
        def fields(pairs):
            nonlocal ambiguous
            item=dict(pairs)
            ambiguous |= len(item)!=len(pairs)
            return item
        chart = (json.loads(raw,object_pairs_hook=fields) if sym in OVERVIEW_OHLC else obj())['chart']
        r = chart['result'][0]
        m = r['meta']
        if m['symbol'].lower() != symbol.lower():
            raise ValueError('行情代码不符')
        if sym in STOCK_KEYS or sym in US_INDICES:
            kind = 'ETF' if sym in ('soxx', 'qqq', 'tech', 'ibit', 'soxl', 'ram') else 'EQUITY'
            if sym in US_INDICES:
                kind='INDEX'
            if (m['currency'], m['dataGranularity'], m['instrumentType'], m['exchangeTimezoneName']) != (
                    'USD', '1d', kind, 'America/New_York'):
                raise ValueError('美股日线口径不符')
            if sym in SECTOR_STOCKS and sym in LISTED_FROM and iso(m['firstTradeDate']) != LISTED_FROM[sym]:
                raise ValueError('美股上市日期不符')
        close = r['indicators']['quote'][0]['close']
        points = [(iso(t),v) for t,v in zip(r['timestamp'],close) if v is not None]
        if sym in STOCK_KEYS or sym in US_INDICES:
            points = [(date,v) for date,v in points if date >= LISTED_FROM.get(sym, START)]
            if (not points or len(r['timestamp']) != len(close) or
                    (sym in US_INDICES and len(points)!=len(close)) or
                    any(date <= prior for (prior,_),(date,_) in zip(points,points[1:])) or
                    any(type(v) not in (int,float) or not math.isfinite(v) or v <= 0 for _,v in points)):
                raise ValueError('美股收盘价或日期无效')
        when = epoch(m['regularMarketTime'])
        # Daily timestamps use the trading date. Avoid treating an overnight futures tick as a second day.
        asof = stamp(when) if points[-1][0] == when.date().isoformat() else points[-1][0]
        note = daily_note(symbol)
        _,item=series(sym,title,unit,'Yahoo Finance · '+symbol,
                      'https://finance.yahoo.com/quote/'+quote(symbol,safe='=')+'/',
                      '日线', note, points, asof)
        candles=[] if ambiguous else overview_ohlc(sym,chart,item)
        if candles:
            item['ohlc']=candles
        yield sym,item
    elif key.startswith(('real','treas')):
        real = key.startswith('real')
        rows = list(csv.DictReader(io.StringIO(raw)))
        for mat in (['10'] if real else ['2','10']):
            kind = 'daily_treasury_'+('real_' if real else '')+'yield_curve'
            cells = [(dt.datetime.strptime(x['Date'],'%m/%d/%Y').date().isoformat(),
                      x.get(mat+' YR') or x.get(mat+' Yr')) for x in rows]
            title = '美国'+mat+'年期'+('实际收益率' if real else '国债收益率')
            yield series('real' if real else 'us'+mat+'y',title,'%','美国财政部',
                         TREAS+'TextView?type='+kind, '交易日','美国交易日结束后发布，非盘中报价', cells)
    elif key in ('h41','h6'):
        rows = list(csv.reader(io.StringIO(raw)))
        codes = rows[5]
        for code,out,title in ([('RESPPMA_N.WW','walcl','美联储总资产'),('RESPPLLDT_N.WW','tga','财政部一般账户 TGA')]
                                if key=='h41' else [('M2.M','m2','美国 M2（季调）')]):
            i = codes.index(code)
            monthly = key=='h6'
            pairs = [(x[0]+('-01' if monthly else ''),float(x[i])/(1 if monthly else 1000))
                     for x in rows[6:] if x and x[i] not in ('ND','NA','','NC')]
            yield series(out,title,BN,'美联储 H.6' if monthly else '美联储 H.4.1',
                         FED+'releases/h6/current/' if monthly else H41,'月度' if monthly else '周度',
                         '月初代表统计月份，次月发布，可能修订' if monthly else '周三时点余额，通常周四发布',pairs)
    elif key=='fedrate':
        rates = obj()['refRates']
        for code,out,title in [('targetRateTo','fed','联邦基金利率目标上限'),
                               ('targetRateFrom','fedlow','联邦基金利率目标下限'),
                               ('percentRate','effr','有效联邦基金利率')]:
            yield series(out,title,'%','纽约联储','https://www.newyorkfed.org/markets/reference-rates/effr',
                         '交易日','按生效日记录，通常下一工作日公布',
                         [(r['effectiveDate'],r[code]) for r in rates if r['type']=='EFFR'])
    elif key=='fedrrp':
        ops = obj()['repo']['operations']
        yield series('rrp','隔夜逆回购 ON RRP',BN,'纽约联储',
                     'https://www.newyorkfed.org/markets/desk-operations/reverse-repo',
                     '交易日','当日获接受金额，剔除小额测试操作',
                     [(r['operationDate'],r['totalAmtAccepted']/1e9) for r in ops
                      if 'small value exercise' not in (r.get('note') or '').lower()])
    elif key=='fear':
        yield series('fear','恐惧与贪婪指数','分','Alternative.me',
                     'https://alternative.me/crypto/fear-and-greed-index/', '日度',
                     '每日更新，第三方综合评分',[(iso(x['timestamp']),x['value']) for x in obj()['data']])
    elif key=='stable':
        yield series('stable','美元稳定币流通量',BN,'DefiLlama',
                     'https://defillama.com/stablecoins','日度','美元锚定币按面值统计，数据会修订',
                     [(iso(x['date']),x['totalCirculating']['peggedUSD']/1e9)
                      for x in obj() if 'peggedUSD' in x.get('totalCirculating',{})])
    elif key=='dvol':
        yield series('dvol','BTC 隐含波动率 DVOL','点','Deribit',
                     'https://www.deribit.com/statistics/BTC/volatility-index','日度',
                     '30 日隐含波动率，最新日线可能未结束',[(iso(x[0]),x[4]) for x in obj()['result']['data']])
    elif key in ('okxoi','okxl','okxf'):
        data = obj()['data']
        name,title,unit = {'okxoi':('oi','BTC 合约持仓量',BN),
                           'okxl':('lsr','BTC 多空账户比','倍'),
                           'okxf':('funding','BTC 永续资金费率','%')}[key]
        if key=='okxf':
            xs = [(x['fundingTime'],float(x.get('realizedRate') or x['fundingRate'])*100) for x in data]
        else:
            xs = [(x[0],float(x[1])/(1e9 if key=='okxoi' else 1)) for x in data]
        xs.sort(key=lambda x:int(x[0]))
        yield series(name,title,unit,'OKX','https://www.okx.com/markets/trading-data',
                     '按结算' if key=='okxf' else '日度',
                     'BTC-USDT 永续，每个 UTC 日最后已结算一期' if key=='okxf' else 'OKX 单一交易所，按源端时间戳换算 UTC 日期',
                     [(iso(t),v) for t,v in xs],stamp(epoch(xs[-1][0])))

    elif key == 'etfnew':
        for sym,label in [('etf','美国现货 BTC ETF 净流量'),('ibitFlow','IBIT 净流量'),('fbtcFlow','FBTC 净流量')]:
            flows=[]
            if sym=='etf':
                # Finalized US session rows from the Farside all-data archive.
                flows.extend(json.loads((BASE/'etf_history.json').read_text()))
            for x in obj()['rows']:
                if (x.get('state')=='FINAL' and not x.get('estimated') and
                        x.get('validation',{}).get('status')=='ACCEPTED' and not x.get('coverage',{}).get('partial')):
                    value = x['total'] if sym=='etf' else x['funds'][sym[:4].upper()]
                    flows.append((x['date'],value))
            yield series(sym,label,MM,'Farside · Bitcoin Almanack',
                         'https://bitcoinalmanack.com/etfs/bitcoin-etf-flow-tracker/','美股交易日',
                         '仅采纳完整日终净申购，收盘后汇总。空白非零，不能用于当日盘中回测',flows)
    elif key == 'ms2':
        points = []
        for row in re.findall(r'<tr[^>]*>(.+?)</tr>',raw,re.S|re.I):
            cells = [re.sub('<[^>]+>', '', a).strip() for a in re.findall(r'<td[^>]*>(.+?)</td>',row,re.S|re.I)]
            if len(cells)!=5 or not re.fullmatch(r'\d{1,2}/\d{1,2}/\d{2,4}',cells[0]): continue
            date = dt.datetime.strptime(cells[0],'%m/%d/%Y' if len(cells[0].split('/')[-1])==4 else '%m/%d/%y').date()
            points.append((date.isoformat(),int(cells[3].replace(',',''))))
        yield series('mstrbtc','Strategy 持币','BTC','Bitbo · Strategy 披露汇总',
                     'https://bitbo.io/treasuries/microstrategy/','不定期','按持仓表披露日，非实时余额',points)
    elif key in ('ddpcm','ddpcm2'):
        rows = obj()['data']
        for metric,name,title,unit in [
            ('CapMVRVCur','mvrv','BTC MVRV','倍'), ('AdrActCnt','addresses','BTC 活跃地址','个'),
            ('SplyCur','btcSupply','比特币供应量','BTC'), ('SplyExNtv','exchange','交易所 BTC 余额','BTC'),
            ('IssTotNtv','issuance','新发行 BTC','BTC'), ('TxCnt','transactions','链上交易笔数','笔'),
            ('FeeTotNtv','fees','链上手续费','BTC'), ('FlowInExNtv','inflow','交易所流入','BTC'),
            ('FlowOutExNtv','outflow','交易所流出','BTC')]:
            if not any(metric in x for x in rows): continue
            yield series(name,title,unit,'Coin Metrics · '+metric,CMURL,'日度',
                         '按 UTC 统计日，存在地址归属误差及历史修订，标签变化也会影响余额',
                         [(x['time'][:10],x.get(metric)) for x in rows])
    elif key=='liq3':
        # Only the public BTC summary displayed on the asset page. No account data.
        m=re.search(r'<script id="__NEXT_DATA__"[^>]*>(.+?)</script>',raw,re.S)
        if not m: raise ValueError('资产页暂缺摘要')
        snap=json.loads(m[1])['props']['pageProps']['snap']
        if snap['symbol']!='BTC': raise ValueError('标的错误')
        liq=snap['liquidation24h']
        for name,title,value in [
            ('liquidations','BTC 24h 爆仓',liq['long']+liq['short']),
            ('longliq','BTC 多头爆仓',liq['long']),('shortliq','BTC 空头爆仓',liq['short']),
            ('spotvol','BTC 24h 现货成交额',snap['spotVolUsd']),('futurevol','BTC 24h 合约成交额',snap['futuresVolUsd']),
            ('totaloi','BTC 跨所持仓量',snap['openInterest'])]:
            yield series(name,title,MM,'CoinGlass', 'https://www.coinglass.com/currencies/BTC',
                         '最新快照' if name=='totaloi' else '滚动 24h',
                         '覆盖部分交易所，UTC 每日保留最新一次快照，非完整自然日',
                         [(iso(snap['updateTime']),value/1e6)],stamp(epoch(snap['updateTime'])))
    elif key=='globalm2b':
        # Visible two-year aggregate chart on the provider's public data page.
        pairs = re.findall(r'\{"date":"(\d{4}-\d\d-\d\d)","valueUsd":(\d+(?:\.\d+)?)\}',raw.replace('\\"','"'))
        if ('Global M2 Chart' not in raw or len(pairs)<100 or
                len(dict(pairs))!=len(pairs) or not all(20000<float(v)<500000 for _,v in pairs)):
            raise ValueError('M2 页面口径待复核')
        yield series('globalm2','全球 M2 估算',BN,'MetricsMonster · 主要经济体',
                     'https://www.metricsmonster.com/data/global-m2-money-supply','每日换算',
                     '以最新已公布 M2 按当日汇率折美元。非全球官方统一口径，日变动受汇率影响', pairs)
    elif key=='fwpage':
        # The published distribution uses the lower edge in basis points. Compare
        # it with the policy band on that exact trade date, not today's target.
        fw=json.JSONDecoder().raw_decode(raw.split('const FW = ',1)[1])[0]
        trade=fw['latest_trade_date']
        generated=fw['generated_at']
        clock=dt.datetime.strptime(generated,'%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=UTC)
        if (not watch_day(trade) or trade>DAY.isoformat() or stamp(clock)!=generated or
                not trade+'T00:00:00Z'<=generated<=stamp(NOW)):
            raise ValueError('交易日或来源时刻无效')
        bands=watch_index((r[0],r) for r in fw['target_rate']['history'] if isinstance(r,list) and r)
        base=watch_base(bands.get(trade))
        if base is None:
            raise ValueError('缺唯一当日目标区间')
        choices=[]
        sessions={}
        seen=set()
        for m in sorted(fw['meetings'],key=lambda item:item['date']):
            meeting=m['date']
            if not watch_day(meeting):
                raise ValueError('会议日期无效')
            if meeting<=trade: continue
            if meeting in seen:
                raise ValueError('重复会议')
            seen.add(meeting)
            rows=watch_index((r.get('d'),r) for r in m['series'] if isinstance(r,dict))
            choice=watch_choice(meeting,rows.get(trade),base)
            if not choice:
                # The first meeting is the headline. Never promote a later one.
                if not choices:
                    raise ValueError('最近会议分布无效')
                continue
            if len(choices)>=16:
                raise ValueError('过多会议')
            sessions[meeting]=rows
            choices.append(choice)
        if not choices: raise ValueError('无未来会议')
        watch=dict(date=trade,**choices[0],base=base,meetings=choices,asOf=generated,**WATCH_META)
        history=watch_history(fw.get('trade_dates'),trade,bands,sessions)
        if history:
            watch['history']=history
        yield 'fedwatch',watch
    elif key in FRED:
        code,title,unit,agency,frequency,note=FRED[key]
        rows=csv.reader(io.StringIO(raw),strict=True)
        if next(rows,None)!=['observation_date',code]:
            raise ValueError('FRED 序列代码不符')
        if key in BEA_LEVELS:
            yield bea_level(key,rows,min(DAY,collected or DAY))
            return
        pairs=[]
        prior=None
        for date,value in rows:
            period=dt.date.fromisoformat(date)
            if (period.isoformat()!=date or period>DAY or (prior and period<=prior) or
                    (period.weekday()!=5 if key=='claims' else period.day!=1)):
                raise ValueError('FRED 统计期无效')
            prior=period
            if value in ('','.'):
                continue
            if not re.fullmatch('[1-9][0-9]{0,9}',value):
                raise ValueError('FRED 读数无效')
            pairs.append((date,int(value)))
        yield series(key,title,unit,agency+' · FRED '+code,
                     'https://fred.stlouisfed.org/series/'+code,frequency,note,pairs)
    elif key in BLS:
        data=obj()['Results']['series'][0]
        code,title=BLS[key]
        if data['seriesID']!=code: raise ValueError('统计代码不符')
        x={int(r['year'])*12+int(r['period'][1:])-1: float(r['value']) for r in data['data']
           if re.fullmatch(r'M(0[1-9]|1[0-2])',r['period']) and r['value']!='-'}
        pairs=[]
        for i,v in x.items():
            if key=='jobs':
                if i-1 not in x: continue
                v-=x[i-1]
            if key in ('cpi','corecpi','ppi'):
                if i-12 not in x: continue
                v=round((v/x[i-12]-1)*100,1)
            pairs.append((f'{i//12:04d}-{1+i%12:02d}-01',v))
        yield series(key,title,'千人' if key in ('jobs','jolts') else '%','BLS · '+code,
                     'https://data.bls.gov/timeseries/'+code,'月度','按统计月份，滞后披露，含修订值',pairs)


def watch_version(watch):
    return watch['date'],watch['asOf'],watch['retrievedAt']


def cached_watch(path):
    with path.open('rb') as f:
        at=stamp(epoch(int(os.fstat(f.fileno()).st_mtime)))
        payload=f.read(8_000_001)
    if len(payload)>8_000_000:
        raise ValueError('缓存过大')
    item=dict(parse('fwpage',payload.decode('utf-8-sig')))['fedwatch']
    if not item['asOf']<=at<=stamp(NOW):
        raise ValueError('缓存采集时刻无效')
    return dict(item,retrievedAt=at)


def fetch(key,source,offline,force,*,prior_watch=None):
    url,ttl=source
    input_path=RAW/key
    error=''
    sym='usd' if key=='us' else key
    overview=sym in OVERVIEW_OHLC
    if overview and url!=daily_url(Y[sym][0]):
        offline=True
        error='行情来源地址不符'
    if key=='fwpage':
        cached=None
        try:
            cached=cached_watch(input_path)
        except FileNotFoundError:
            pass
        except Exception:
            error='会议缓存无效'
        prior=previous_watch(prior_watch)
        if prior and (not cached or watch_version(prior)>watch_version(cached)):
            force=True
        if url!=WATCH_META['url']:
            offline=True
            error='会议来源地址不符'
        force=force or not cached
    if not offline and (force or not input_path.exists() or time.time()-input_path.stat().st_mtime>ttl*60):
        try:
            if key in BEA_LEVELS and url!=fred_csv(FRED[key][0]):
                raise ValueError('FRED 地址不符')
            headers={'Accept':'text/csv'} if key in FRED else {
                'Accept-Encoding':'gzip','User-Agent':'Mozilla/5.0 (compatible, MacroLab/1.0 personal research)'}
            if key=='etfTftc':
                if url!=TFTC+'/data.json':
                    raise ValueError('TFTC 地址不符')
                headers={'Accept':'application/json'}
            req=Request(url,headers=headers)
            with urlopen(req,timeout=12) as res:
                if overview and (res.geturl()!=url or res.status!=200 or 'Content-Range' in res.headers):
                    raise ValueError('行情来源或响应状态不符')
                if key in BEA_LEVELS and (res.geturl()!=url or getattr(res,'status',200)!=200):
                    raise ValueError('FRED 响应来源或状态不符')
                if key=='etfTftc' and (res.geturl()!=url or res.status!=200):
                    raise ValueError('TFTC 响应来源或状态不符')
                if key=='fwpage' and (res.geturl()!=url or res.status!=200):
                    raise ValueError('会议来源或响应状态不符')
                payload=res.read(8_000_001)
                if key=='fwpage':
                    headers=getattr(res,'headers',{})
                    length=headers.get('Content-Length')
                    if ('Content-Range' in headers or len(payload)>8_000_000 or
                            (length is not None and int(length)!=len(payload))):
                        raise ValueError('会议响应不完整')
            if payload.startswith(b'\x1f\x8b'):
                with gzip.GzipFile(fileobj=io.BytesIO(payload)) as gz:
                    payload=gz.read(8_000_001)
            if len(payload)>8_000_000: raise ValueError('响应过大')
            new=list(parse(key,payload.decode('utf-8-sig')))
            if not new: raise ValueError('缺少数据')
            if key=='fwpage':
                version=watch_version(dict(new[0][1],retrievedAt=stamp(NOW)))
                if any(old and version<watch_version(old) for old in (cached,prior)):
                    raise ValueError('会议版本回退')
            if key=='etfTftc':
                if input_path.exists():
                    try:
                        prior,_=tftc_cache(json.loads(input_path.read_bytes(),object_pairs_hook=unique_fields))
                    except (KeyError,ValueError,TypeError,IndexError):
                        prior=None
                    if prior and prior[1]['asOf']>new[0][1]['asOf']:
                        raise ValueError('TFTC 截止日回退')
                payload=json.dumps(dict(points=new[0][1]['points'],retrievedAt=stamp(NOW))).encode()
            atomic(input_path,payload)
            return key,new,'',stamp(NOW)
        except Exception as exc:
            error=f'刷新失败 {type(exc).__name__}，沿用上次可用观测'
    if key=='fwpage':
        if cached:
            at=cached.pop('retrievedAt')
            return key,[('fedwatch',cached)],error,at
        return key,[],error or '原始缓存不足',''
    if input_path.exists():
        try:
            if key=='etfTftc':
                item,at=tftc_cache(json.loads(input_path.read_bytes(),object_pairs_hook=unique_fields))
                return key,[item],error,at
            at=epoch(int(input_path.stat().st_mtime))
            if (key in BEA_LEVELS or overview) and at>NOW:
                raise ValueError('缓存时间晚于采集批次')
            cached=list(parse(key,input_path.read_text(encoding='utf-8-sig'),collected=at.date()))
            return key,cached,error,stamp(at)
        except Exception as exc:
            error=f'数据格式有变 {type(exc).__name__}，保留上次可用观测'
    return key,[],error or '原始缓存不足',''


def same_early_close(key,new,old,errors,batch):
    """A provider may replace a 16:00 ET mark with an earlier post-close tick.
    Accept only a fresh, identical five-year window; never revise a price or
    transfer the later timestamp from an older copy to the new observation.
    """
    if key not in US_INDICES or key in errors or new['retrievedAt']!=stamp(NOW):
        return False
    date=new['asOf'][:10]
    if date not in EARLY_CLOSE or old['asOf']!=date+'T21:00:00Z':
        return False
    if not date+'T18:00:00Z'<=new['asOf']<old['asOf']:
        return False
    try:
        for clock in (new['asOf'],old['retrievedAt'],batch):
            if stamp(dt.datetime.strptime(clock,'%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=UTC))!=clock:
                return False
    except (ValueError,TypeError,KeyError):
        return False
    if not (old['asOf']<=old['retrievedAt']<=batch<new['retrievedAt']):
        return False
    if any(old.get(k)!=new[k] for k in ('name','unit','frequency','source','url')) or old.get('derived'):
        return False
    rows=new['points']
    # A rolling five-year query can drop only the prefix outside that window.
    cutoff=DAY.replace(year=DAY.year-5,day=28 if DAY.month==2 and DAY.day==29 else DAY.day).isoformat()
    if len(rows)<1000 or rows[-1][0]!=date:
        return False
    prior=[tuple(row) for row in old['points'] if row[0]>=min(cutoff,rows[0][0])]
    return prior==[tuple(row) for row in rows]


def previous_watch(watch):
    # A pre-upgrade snapshot could already contain a rounded 100.01%.
    # Keep a sound headline if only its optional extension is unusable.
    def valid(day,allowed=None):
        base=day['base']
        prior=day['date']
        if (not watch_day(prior) or type(base) is not int or not -2**53<base<2**53-25
                or not isinstance(day['meetings'],list) or not 1<=len(day['meetings'])<=16):
            return False
        for row in day['meetings']:
            meeting=row['meeting']
            if (not watch_day(meeting) or meeting<=prior or (allowed is not None and meeting not in allowed)
                    or any(type(row[k]) not in (int,float) for k in ('cut','hold','hike'))
                    or watch_choice(meeting,row,base,published=True)!=row):
                return False
            prior=meeting
        return True

    try:
        if (not isinstance(watch,dict) or any(watch.get(k)!=v for k,v in WATCH_META.items()) or
                set(watch)-{'history'}!=set(WATCH_META)|{'meeting','cut','hold','hike','dist',
                    'date','base','meetings','retrievedAt','asOf'} or not valid(watch)):
            return None
        if any(watch[k]!=v or isinstance(watch[k],bool) for k,v in watch['meetings'][0].items()):
            return None
        clocks=[watch['asOf'],watch['retrievedAt']]
        if (any(stamp(dt.datetime.strptime(t,'%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=UTC))!=t for t in clocks)
                or not watch['date']+'T00:00:00Z'<=clocks[0]<=clocks[1]<=stamp(NOW)):
            return None
    except (KeyError,ValueError,TypeError,AttributeError):
        return None
    if 'history' not in watch:
        return watch
    current={m['meeting'] for m in watch['meetings']}
    history=watch['history']
    prior=''
    try:
        if isinstance(history,list) and 1<=len(history)<=30:
            for day in history:
                if (set(day)!={'date','base','meetings'} or not prior<day['date']<watch['date']
                        or not valid(day,current)):
                    break
                prior=day['date']
            else:
                return watch
    except (KeyError,ValueError,TypeError,AttributeError):
        pass
    return {k:v for k,v in watch.items() if k!='history'}


def previous_level(key,old):
    # Rebuild only validated fields. Never import old points into a fresh
    # release: a missing observation may reflect a provider withdrawal.
    try:
        at=dt.datetime.strptime(old['retrievedAt'],'%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=UTC)
        if at>NOW or old.get('derived') or stamp(at)!=old['retrievedAt']:
            return None
        rows=[]
        for date,value in old['points']:
            if type(value) not in (int,float):
                return None
            rows.append((date,str(value)))
        _,item=bea_level(key,rows,at.date())
        if any(old.get(k)!=v for k,v in item.items() if k!='points'):
            return None
        return dict(item,retrievedAt=stamp(at),cached=True)
    except (KeyError,TypeError,ValueError,AttributeError):
        return None


def assemble(runs,previous):
    result={}
    watch=previous_watch(previous.get('fedwatch'))
    errors={}
    for key,parsed,err,at in runs:
        if err:errors[key]=err
        for code,new in parsed:
            if code=='fedwatch':
                candidate=previous_watch(dict(new,retrievedAt=at))
                if candidate and (not watch or watch_version(candidate)>=watch_version(watch)):
                    watch=candidate
                else:
                    errors.setdefault('fwpage','会议观测无效或早于已核验版本')
                continue
            if code in result:
                new['points']=sorted(dict(result[code]['points']+new['points']).items())
                new['asOf']=max(result[code]['asOf'],new['asOf'])
            new['retrievedAt']=at
            if (code in BEA_LEVELS or code=='etfTftc') and err:
                new['cached']=True
            result[code]=new
    for k,old in previous.get('series',{}).items():
        if k=='etfTftc':
            # Only the dedicated aggregate cache can supply a fallback.
            continue
        if k in BEA_LEVELS:
            prior=previous_level(k,old)
            if prior and (k not in result or result[k]['asOf']<prior['asOf'] or
                          result[k]['retrievedAt']<prior['retrievedAt']):
                result[k]=prior
                errors.setdefault(k,'未取得更新的同口径观测，沿用上次核验版本')
            continue
        if k not in result or result[k]['asOf']<old['asOf']:
            if k in result and same_early_close(k,result[k],old,errors,previous.get('asOf')):
                result[k]['delay']=EARLY_NOTE
            else:
                result[k]={**old,'cached':True}
                # Without the original quote vectors there is no independent
                # proof of the old opens or extremes. Keep cached closes only.
                result[k].pop('ohlc',None)
                continue
        # Store the most recent published version, never forward-fill missing days.
        # Only merge close history. A revised, absent or broken new candle
        # must not be filled from a prior publication, even at equal close.
        p=dict(old['points'])
        if k in STOCK_KEYS:
            # Retain only history preceding the refreshed range. Reusing an
            # older intraday quote for a gap would promote it to a close.
            first = result[k]['points'][0][0]
            p = {d:v for d,v in p.items() if LISTED_FROM.get(k, START) <= d < first}
        p.update(result[k]['points'])
        result[k]['points']=[(day,p[day]) for day in sorted(p) if day>=START]
    def common(*labels):
        maps=[dict(result[x]['points']) for x in labels]
        for day in sorted(set(maps[0]).intersection(*maps[1:])):
            yield day,[m[day] for m in maps]
    def derived(*args):
        key,item=series(*args)
        result[key]=dict(item,retrievedAt=stamp(NOW),derived=True)
    if {'us10y','us2y'}<=result.keys():
        derived('curve','美债 10Y − 2Y 利差','bp','美国财政部 · 计算',TREAS+'TextView?type=daily_treasury_yield_curve',
                '交易日','同一交易日两期限收益率之差，单位为基点',[(d,(a-b)*100) for d,(a,b) in common('us10y','us2y')])
    if {'walcl','tga','rrp'}<=result.keys():
        derived('liquidity','美联储净流动性估算',BN,'美联储 H.4.1 与纽约联储 · 计算',H41,'周度',
                '周三总资产 − 同日 TGA − ON RRP。非官方指标，非全球流动性，不补缺失日',
                [(d,a-b-c) for d,(a,b,c) in common('walcl','tga','rrp')])
    if {'inflow','outflow'}<=result.keys():
        derived('netflow','交易所净流入','BTC','Coin Metrics · 计算',CMURL,'日度',
                '流入减流出。含地址重标，转账不能直接视为买卖',[(d,a-b) for d,(a,b) in common('inflow','outflow')])
    batch=stamp(NOW)
    for key,item in result.items():
        if 'ohlc' in item and not publishable_ohlc(key,item,batch):
            result[key]={k:v for k,v in item.items() if k!='ohlc'}
    output=dict(asOf=batch,series=result,errors=errors)
    if watch and watch['meeting']>=DAY.isoformat():output['fedwatch']=watch
    return output


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--cache-only',action='store_true',help='离线重新解析缓存')
    p.add_argument('--force',action='store_true',help='忽略来源最低刷新间隔')
    p.add_argument('--list',action='store_true',help='打印公开数据 URL')
    args=p.parse_args()
    urls=sources()
    if args.list:
        print(json.dumps({k:v[0] for k,v in urls.items()}))
        return
    previous=json.loads(OUT.read_text()) if OUT.exists() else {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        results=pool.map(lambda k:fetch(k,urls[k],args.cache_only,args.force,
                                        prior_watch=previous.get('fedwatch')),urls)
        body=assemble(results,previous)
    if not body['series']:raise SystemExit('未获得可用数据')
    if body['errors'] and all(k in body['errors'] for k in urls if k!='etfTftc') and previous:
        print('全部刷新失败，使用原有快照',file=sys.stderr)
        return
    atomic(OUT,json.dumps(body,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode())
    print(len(body['series']),'条序列',len(body['errors']),'个数据源未更新',body['errors'])


if __name__=='__main__':
    main()
