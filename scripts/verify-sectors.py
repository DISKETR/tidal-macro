"""Compare the small CPI sector archive to local Yahoo chart responses.

The file names are <symbol>.json. See README for the query. The daily
Close is already on the provider's split basis. Never apply splits twice.
"""
import argparse
import datetime as dt
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / 'content/sector-closes.json'
SYMBOLS = ('MU', 'SNDK', 'SOXX', 'QQQ', 'NVDA', 'XLK', 'MSTR', 'IBIT')
FIRST = dt.date(2026, 11, 9)
LAST = dt.date(2026, 12, 14)
# Both CPI windows are in EST. Thanksgiving is closed. Nov 27 closed early.
SESSIONS = [str(d) for i in range((LAST-FIRST).days + 1)
            if (d := FIRST+dt.timedelta(days=i)).weekday() < 5 and d != dt.date(2026, 11, 26)]


def require(ok, why):
    if not ok:
        raise ValueError(why)


def date_of(timestamp):
    return dt.datetime.fromtimestamp(timestamp, dt.timezone.utc).date().isoformat()


def extract(symbol, raw):
    chart = json.loads(raw)['chart']
    require(not chart['error'] and len(chart['result']) == 1, 'Bad chart response')
    result = chart['result'][0]
    meta = result['meta']
    kind = 'EQUITY' if symbol in ('MU', 'SNDK', 'NVDA', 'MSTR') else 'ETF'
    expected = dict(symbol=symbol, currency='USD', exchangeTimezoneName='America/New_York',
                    dataGranularity='1d', instrumentType=kind)
    require(all(meta[k] == v for k, v in expected.items()), 'Unexpected instrument ' + symbol)
    require(meta['regularMarketTime'] >= dt.datetime(2026, 12, 14, 21, tzinfo=dt.timezone.utc).timestamp(),
            'Unfinished final session')
    close = result['indicators']['quote'][0]['close']
    require(len(close) == len(result['timestamp']), 'Length mismatch')
    quotes = {}
    for stamp, value in zip(result['timestamp'], close):
        date = date_of(stamp)
        if not str(FIRST) <= date <= str(LAST):
            continue
        require(date not in quotes and isinstance(value, (int, float)) and math.isfinite(value) and value > 0,
                'Invalid or duplicate close ' + date)
        quotes[date] = round(value, 8)
    require(sorted(quotes) == SESSIONS, 'Unexpected trading dates ' + symbol)
    splits = []
    for row in result.get('events', {}).get('splits', {}).values():
        date = date_of(row['date'])
        if '2021-12-15' <= date <= str(LAST):
            require(row['numerator'] > 0 and row['denominator'] > 0, 'Invalid split ratio')
            splits.append([date, row['splitRatio']])
    return dict(closes=[quotes[d] for d in SESSIONS], splits=sorted(splits))


def build(folder):
    assets = {s: extract(s, (folder/(s+'.json')).read_bytes()) for s in SYMBOLS}
    require(['2026-11-20', '8:1'] in assets['SNDK']['splits'], 'Missing SNDK split')
    require(['2026-11-05', '3:1'] in assets['SOXX']['splits'], 'Missing SOXX split')
    return dict(source='Yahoo Finance', field='indicators.quote[0].close', checked='2026-12-15',
                dates=SESSIONS, assets=assets)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    args = parser.parse_args()
    data = build(args.folder)
    require(data == json.loads(ARCHIVE.read_bytes()), 'Archive or split history changed')
    print(len(SYMBOLS), 'symbols ×', len(SESSIONS), 'verified USD closes')
