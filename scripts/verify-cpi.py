"""Reproduce the CPI minute evidence from local Binance spot archives, offline.

Provide each ZIP and its public .CHECKSUM. No data is fetched by this script.
The default checks the tracked manifest. --write regenerates it after checks.
"""
import argparse
import csv
import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / 'content/cpi-evidence.json'
UTC = dt.timezone.utc
MINUTE = dt.timedelta(minutes=1)
CASES = {
    'us22': ('2022-09-13T12:30Z', ['2022-09'], ['BTCUSDT', 'ETHUSDT']),
    'cpi26': ('2026-11-10T13:30Z', ['2026-11'], ['BTCUSDT']),
    'nov26': ('2026-12-10T13:30Z', [f'2026-12-{d:02d}' for d in range(3, 12)], ['BTCUSDT']),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load(folder, name, checksums):
    path = folder / (name + '.zip')
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    expected = (folder / (path.name + '.CHECKSUM')).read_text().split()
    require(expected == [digest, path.name], 'Checksum mismatch ' + name)
    checksums[name] = digest
    with zipfile.ZipFile(path) as archive, archive.open(name + '.csv') as data:
        for row in csv.reader(io.TextIOWrapper(data, encoding='ascii')):
            # Binance spot files changed from milliseconds to microseconds in 2025.
            scale = 1_000_000 if int(row[0]) >= 10**15 else 1000
            start, end = int(row[0]), int(row[6])
            require(start % (60*scale) == 0 and end == start + 60*scale - 1, 'Incomplete minute')
            stamp = dt.datetime.fromtimestamp(start // scale, UTC)
            require(stamp.date().isoformat().startswith(name.split('-1m-')[1]), 'Wrong archive date')
            yield stamp, tuple(float(row[i]) for i in (1, 4, 3, 2))


def build(folder):
    html = (ROOT / 'public/index.html').read_text(encoding='utf8')
    raw = html.split('var ty=', 1)[1].split('};', 1)[0] + '}'
    replay = json.loads(re.sub(r'([{,])(\w+):', r'\1"\2":', raw))
    checksums, cases = {}, {}
    for key, (iso, dates, symbols) in CASES.items():
        event = replay[key]
        require(event['iso'] == iso, key + ' release time')
        anchor = dt.datetime.fromisoformat(iso.replace('Z', '+00:00'))
        cases[key] = {'iso': iso}
        for symbol in symbols:
            bars = {}
            for date in dates:
                for stamp, values in load(folder, symbol + '-1m-' + date, checksums):
                    require(stamp not in bars, 'Duplicate minute')
                    bars[stamp] = values
            closes = cases[key][symbol] = {}
            count = 0
            for minutes, mark in event['marks'].items():
                n = int(minutes)
                for offset, field in [(-n, 'from'), (0, 'base'), (n, 'to')]:
                    if mark[field] is None:
                        continue
                    stamp = anchor + (offset - 1) * MINUTE
                    price = bars[stamp][1]
                    if symbol == 'BTCUSDT':
                        require(price == mark[field], f'{key} {n} {field}')
                    closes[str(offset)] = [stamp.strftime('%Y-%m-%dT%H:%MZ'), price]
                if symbol != 'BTCUSDT':
                    continue
                candles = mark['candles']
                width = candles[1][0] - candles[0][0]
                for index, (offset, *candle) in enumerate(candles):
                    require(offset == (index-20) * width, f'{key} misaligned chart')
                    rows = [bars[anchor+(offset+i)*MINUTE] for i in range(width)]
                    actual = [rows[0][0], rows[-1][1], min(r[2] for r in rows), max(r[3] for r in rows)]
                    require(candle == actual, f'{key} {n} candle {offset}')
                    count += 1
            print(key, symbol, len(closes), 'minute closes,', count, 'chart candles verified')
    return {'archives': checksums, 'cases': cases}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    result = build(args.folder)
    if args.write:
        MANIFEST.write_text(json.dumps(result, indent=2) + '\n', encoding='utf8')
    else:
        require(result == json.loads(MANIFEST.read_text()), 'Evidence manifest differs')
