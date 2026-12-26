"""Official BEA, regular FOMC and selected BLS calendars. No results inferred."""
import argparse
import datetime as dt
from html import unescape
import json
import os
from pathlib import Path
import re
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

UTC = dt.timezone.utc
FILE = Path(__file__).resolve().parents[1] / 'public/store/calendar.json'
BEA = 'https://www.bea.gov/news/schedule'
FOMC = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'
BLS = 'https://www.bls.gov/schedule/{}/home.htm'
REVIEW = dict(fallback='reviewed',reviewed='2026-12-26')
MONTHS = 'January February March April May June July August September October November December'.split()
FIRST = '2026-12-13'
TTL = dt.timedelta(hours=12)
BLS_TOPICS = {
    'Consumer Price Index': ('cpi', '消费者价格指数 CPI', 5, '区分整体与核心 CPI，核对月率和同比口径。'),
    'Producer Price Index': ('ppi', '生产者价格指数 PPI', 4, '核对最终需求价格，区分商品与服务。'),
    'Employment Situation': ('jobs', '非农就业报告', 5, '对照新增非农就业、失业率和工资，并核对前月修订。'),
    'Job Openings and Labor Turnover Survey': ('jolts', '职位空缺与劳动力流动 JOLTS', 4, '对照职位空缺、招聘和主动离职，注意统计月份。'),
}
# 2027 annual list cross-checked 2026-12-26 against the four BLS schedules
# under /schedule/news_release/{cpi,ppi,empsit,jolts}.htm. Release date,
# Eastern clock, topic and reference month are explicit, including JOLTS gaps.
REVIEWED_BLS = (
    ('01-05', '10:00', 'jolts', '2026-11'),
    ('01-08', '08:30', 'jobs', '2026-12'),
    ('01-13', '08:30', 'cpi', '2026-12'),
    ('01-14', '08:30', 'ppi', '2026-12'),
    ('02-02', '10:00', 'jolts', '2026-12'),
    ('02-05', '08:30', 'jobs', '2027-01'),
    ('02-11', '08:30', 'cpi', '2027-01'),
    ('02-12', '08:30', 'ppi', '2027-01'),
    ('03-05', '08:30', 'jobs', '2027-02'),
    ('03-09', '10:00', 'jolts', '2027-01'),
    ('03-10', '08:30', 'cpi', '2027-02'),
    ('03-12', '08:30', 'ppi', '2027-02'),
    ('03-30', '10:00', 'jolts', '2027-02'),
    ('04-02', '08:30', 'jobs', '2027-03'),
    ('04-13', '08:30', 'cpi', '2027-03'),
    ('04-14', '08:30', 'ppi', '2027-03'),
    ('05-04', '10:00', 'jolts', '2027-03'),
    ('05-07', '08:30', 'jobs', '2027-04'),
    ('05-12', '08:30', 'cpi', '2027-04'),
    ('05-13', '08:30', 'ppi', '2027-04'),
    ('06-02', '10:00', 'jolts', '2027-04'),
    ('06-04', '08:30', 'jobs', '2027-05'),
    ('06-10', '08:30', 'cpi', '2027-05'),
    ('06-11', '08:30', 'ppi', '2027-05'),
    ('06-29', '10:00', 'jolts', '2027-05'),
    ('07-02', '08:30', 'jobs', '2027-06'),
    ('07-14', '08:30', 'cpi', '2027-06'),
    ('07-15', '08:30', 'ppi', '2027-06'),
    ('08-03', '10:00', 'jolts', '2027-06'),
    ('08-06', '08:30', 'jobs', '2027-07'),
    ('08-10', '08:30', 'ppi', '2027-07'),
    ('08-11', '08:30', 'cpi', '2027-07'),
    ('08-31', '10:00', 'jolts', '2027-07'),
    ('09-03', '08:30', 'jobs', '2027-08'),
    ('09-10', '08:30', 'ppi', '2027-08'),
    ('09-14', '08:30', 'cpi', '2027-08'),
    ('10-05', '10:00', 'jolts', '2027-08'),
    ('10-08', '08:30', 'jobs', '2027-09'),
    ('10-14', '08:30', 'cpi', '2027-09'),
    ('10-15', '08:30', 'ppi', '2027-09'),
    ('11-02', '10:00', 'jolts', '2027-09'),
    ('11-05', '08:30', 'jobs', '2027-10'),
    ('11-10', '08:30', 'cpi', '2027-10'),
    ('11-12', '08:30', 'ppi', '2027-10'),
    ('12-01', '10:00', 'jolts', '2027-10'),
    ('12-03', '08:30', 'jobs', '2027-11'),
    ('12-10', '08:30', 'cpi', '2027-11'),
    ('12-15', '08:30', 'ppi', '2027-11'),
)


def event(time, topic, title, score, before):
    iso = time.astimezone(UTC).strftime('%Y-%m-%dT%H:%MZ')
    return dict(id='auto-'+topic+'-'+iso[:10], iso=iso, topic=topic, title=title, score=score,
                before=before, source='美联储' if topic=='fed' else 'BEA',
                url=FOMC if topic=='fed' else BEA)


def bls_event(date, clock, period, definition):
    topic, label, score, note = definition
    local = dt.datetime.fromisoformat(f'{date}T{clock}').replace(tzinfo=ZoneInfo('America/New_York'))
    title = f'美国 {period.year} 年 {period.month} 月{label}'
    return dict(event(local, topic, title, score, note), source='BLS', url=BLS.format(date.year))


def reviewed_bls():
    definitions = {v[0]: v for v in BLS_TOPICS.values()}
    for day, clock, topic, period in REVIEWED_BLS:
        row = bls_event(dt.date.fromisoformat('2027-'+day), clock,
                        dt.date.fromisoformat(period+'-01'), definitions[topic])
        yield dict(row, **REVIEW)


def upgrade_bls_excerpt(calendar):
    """Upgrade only the exact previous reviewed excerpt. Never relabel live data."""
    status = calendar['sources'].get('BLS', {})
    rows = [r for r in calendar['items'] if r['source'] == 'BLS']
    manual = [r for r in rows if 'fallback' in r or 'reviewed' in r]
    marked = 'fallback' in status or 'reviewed' in status
    if not marked and not manual:
        return False
    full = list(reviewed_bls())
    previous = full[:13]
    if any(type(row.get('score')) is not int for row in manual):
        raise ValueError('invalid reviewed BLS score')
    # A later annual scrape may retain the reviewed year as history.
    if not marked:
        source = re.fullmatch(r'https://www\.bls\.gov/schedule/(\d{4})/home\.htm', status.get('url',''))
        if (source and int(source[1]) > 2027 and manual in (previous, full)
                and all('2027' < row['iso'][:4] <= source[1] for row in rows if row not in manual)):
            return False
    expected = dict(ok=False, count=len(rows), url=BLS.format(2027), **REVIEW)
    if ({k:v for k,v in status.items() if k != 'error'} != expected
            or status.get('ok') is not False or type(status.get('count')) is not int
            or rows not in (previous, full)):
        raise ValueError('invalid reviewed BLS cache')
    if rows == full:
        return False
    calendar['items'].extend(full[len(previous):])
    status['count'] = len(full)
    return True


def bls_calendar(text, year):
    # Annual list rows are Date / Time / Release. Parsing one row at a time
    # prevents borrowing a clock from a neighbouring release or holiday.
    plain = ' '.join(unescape(re.sub(r'<[^>]+>', ' ', text)).split())
    zones = plain.split('All times on calendar are ')[1:]
    if not zones or not all(re.match(r'Eastern Time(?:\s*\.|$)', zone) for zone in zones):
        raise ValueError('BLS timezone')
    periods = set()
    rows = []
    for row in re.findall(r'<tr\b[^>]*>(.*?)</tr\s*>', text, re.I | re.S):
        line = ' '.join(unescape(re.sub(r'<[^>]+>', ' ', row)).split())
        if not any(name+' for ' in line for name in BLS_TOPICS):
            continue
        match = re.fullmatch(r'(\w+), (\w+) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (AM|PM) (.+) for (\w+) (\d{4})', line)
        if not match or match[8] not in BLS_TOPICS or not 1 <= int(match[5]) <= 12:
            raise ValueError('BLS row')
        day = dt.date(int(match[4]), MONTHS.index(match[2])+1, int(match[3]))
        period = dt.date(int(match[10]), MONTHS.index(match[9])+1, 1)
        weekday = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split()[day.weekday()]
        key = (match[8], period)
        if (day.year != year or day.weekday() >= 5 or weekday != match[1]
                or not dt.date(2026, 1, 1) <= period < day.replace(day=1) or key in periods):
            raise ValueError('BLS date')
        periods.add(key)
        clock = dt.time(int(match[5]) % 12 + (12 if match[7]=='PM' else 0), int(match[6]))
        definition = BLS_TOPICS[match[8]]
        if clock != (dt.time(10) if definition[0]=='jolts' else dt.time(8,30)):
            raise ValueError('BLS time')
        rows.append(bls_event(day, clock, period, definition))
    if {name for name, _ in periods} != set(BLS_TOPICS):
        raise ValueError('incomplete BLS calendar')
    return rows


def merge_bls(fresh, cached, year):
    # A title uniquely identifies a topic and reference month. A rescheduled
    # release may move dates, but a truncated response must not erase periods.
    required = {row['title'] for row in cached if row['iso'][:4] == str(year)}
    if year == 2027:
        required.update(row['title'] for row in reviewed_bls())
    if not required.issubset(row['title'] for row in fresh):
        raise ValueError('missing BLS release')
    merged = fresh + [row for row in cached if row['iso'][:4] < str(year)]
    if len({row['title'] for row in merged}) != len(merged):
        raise ValueError('duplicate BLS period')
    return merged


def bls_year(now, items):
    # After the final December release keep polling the next annual list.
    # Never alternate between two annual URLs after the first successful roll.
    if now.year < 2027:
        return 2027
    if now.month == 12:
        stamps = [item['iso'] for item in items if item['source']=='BLS']
        current = now.strftime('%Y-%m-%dT%H:%MZ')
        if any(s[:4] == str(now.year+1) for s in stamps) or (
                any(s[:4] == str(now.year) for s in stamps) and max(stamps) <= current):
            return now.year + 1
    return now.year


def bea_calendar(text):
    text = re.sub(r'\r?\n[ \t]', '', text)
    for body in re.findall(r'BEGIN:VEVENT(.*?)END:VEVENT', text, re.S):
        if 'STATUS:CANCELLED' in body:
            continue
        summary = re.search(r'SUMMARY:(.+)', body)
        if not summary:
            continue
        title = summary[1].strip().replace(r'\,', ',')
        if title.startswith(('GDP (', 'Gross Domestic Product,')):
            label = next((ch for en, ch in [('Advance', '初值'), ('Second','第二次估算'), ('Third','第三次估算')] if en+' Estimate' in title), '')
            quarter = re.search(r'(\d)\w+ Quarter(?: and Year)? (\d{4})', title)
            period = f'{quarter[2]} 年第 {quarter[1]} 季度' if quarter else ''
            args = ('gdp',f'美国 {period} GDP {label}',5 if label=='初值' else 4,
                    '对照消费、投资与库存变化，判断增长是否来自持续需求。')
        elif title.startswith(('Personal Income and Outlays,','U.S. International Trade in Goods and Services,')):
            period = re.search(r', (\w+)(?: and Annual)? (\d{4})',title)
            date = f'{period[2]} 年 {MONTHS.index(period[1])+1} 月' if period else ''
            if title.startswith('Personal'):
                args = ('pce',f'美国 {date}个人收入与 PCE',5,'分开看核心 PCE 月率与实际支出，判断需求和物价是否同步降温。')
            else:
                args = ('trade',f'美国 {date}商品与服务贸易',3,'区分进口和出口变化，核对商品价格与实际贸易量。')
        else:
            continue
        stamp = re.search(r'DTSTART(?:;[^:\r\n]+)?:(\d{8}T\d{6}Z)',body)
        if not stamp:
            raise ValueError('BEA timestamp')
        time = dt.datetime.strptime(stamp[1],'%Y%m%dT%H%M%SZ').replace(tzinfo=UTC)
        if time.date().isoformat() >= FIRST:
            yield event(time,*args)


def fed_calendar(text):
    zone = ZoneInfo('America/New_York')
    chunks = re.split(r'>(\d{4}) FOMC Meetings<',text)
    for year, section in zip(chunks[1::2], chunks[2::2]):
        if year < FIRST[:4]:
            continue
        for block in section.split('fomc-meeting__month')[1:]:
            if 'Strategy Meeting' in block or 'unscheduled' in block.lower():
                continue
            month = re.search(r'<strong>([^<]+)</strong>',block)
            days = re.search(r'fomc-meeting__date[^>]*>\s*(\d+)-(\d+)(\*?)\s*<',block)
            if not month or not days:
                continue
            abbreviation = month[1].strip().split('/')[-1][:3]
            m = next(j for j,v in enumerate(MONTHS,1) if v.startswith(abbreviation))
            t = dt.datetime(int(year),m,int(days[2]),14,tzinfo=zone)
            if t.date().isoformat() >= FIRST:
                extra = '及经济预测' if days[3] else ''
                yield event(t,'fed',f'美联储 {m} 月利率决议{extra}（暂定）',5,
                            '日期可能调整，发布时间按美东 14:00 惯例暂估。以联储通知为准。对照会前期货定价与政策声明。')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--seed',type=Path)
    parser.add_argument('--force',action='store_true')
    parser.add_argument('--bls-reviewed-only',action='store_true',
                        help='Offline: add the reviewed BLS excerpt or extend the exact previous excerpt')
    args=parser.parse_args()
    now=dt.datetime.now(UTC).replace(microsecond=0)
    old=json.loads(FILE.read_text(encoding='utf8')) if FILE.exists() else {'sources':{},'items':[]}
    state=old['sources']
    upgraded=upgrade_bls_excerpt(old)
    if args.bls_reviewed_only:
        if not old['items'] or args.force or args.seed or (not upgraded and any(x['source']=='BLS' for x in old['items'])):
            parser.error('reviewed BLS requires a calendar without BLS or with only the previous excerpt')
        if not upgraded:
            rows=list(reviewed_bls())
            old['items'].extend(rows)
            prior=state.get('BLS',{})
            state['BLS']=dict(ok=False,count=len(rows),url=BLS.format(2027),**REVIEW)
            if 'error' in prior:
                state['BLS']['error']=prior['error']
        write_calendar(old)
        print('Reviewed BLS excerpt',state['BLS']['count'])
        return
    year=bls_year(now,old['items'])
    items=[]
    changed=False
    for src, url, parse, seed in [('BEA',BEA+'/ics/online-calendar-subscription.ics',bea_calendar,'bea.ics'),
                                  ('美联储',FOMC,fed_calendar,'fedcal.ics'),
                                  ('BLS',BLS.format(year),lambda text:bls_calendar(text,year),'bls.html')]:
        prev=state.get(src,{})
        rows=[x for x in old['items'] if x['source']==src]
        if not (args.force or args.seed) and rows and prev.get('ok') and prev.get('at') and prev.get('url')==url:
            if dt.timedelta() <= now-dt.datetime.fromisoformat(prev['at']) < TTL:
                items.extend(rows)
                continue
        changed=True
        try:
            if args.seed:
                data=(args.seed/seed).read_text(encoding='utf-8-sig')
            else:
                req=Request(url,headers={'User-Agent':'MacroLab calendar reader/1.0'})
                with urlopen(req,timeout=12) as f:
                    if src=='BLS' and (f.status != 200 or f.geturl() not in (url, url.removesuffix('home.htm'))):
                        raise ValueError('unexpected BLS response')
                    raw=f.read(3000001)
                    if len(raw)>3000000:
                        raise ValueError('response too large')
                    data=raw.decode('utf-8-sig')
            fresh=list(parse(data))
            if src=='BLS':
                fresh=merge_bls(fresh,rows,year)
            if not fresh or len(set(x['id'] for x in fresh))!=len(fresh):
                raise ValueError('empty or ambiguous calendar')
            rows=fresh
            state[src]=dict(ok=True,at=now.isoformat(),count=len(rows),url=url)
        except Exception as e:
            if src=='BLS' and not rows and year==2027 and now.date()<=dt.date.fromisoformat('2027-'+REVIEWED_BLS[-1][0]):
                rows=list(reviewed_bls())
                prev=REVIEW
            elif src=='BLS' and year>2027 and prev.get('fallback')=='reviewed':
                # Only the retained 2027 rows, not the new source, were reviewed.
                prev={}
            state[src]=dict(prev,ok=False,url=url,error=type(e).__name__,count=len(rows))
        items.extend(rows)
    if changed:
        write_calendar(dict(items=items,checked=now.isoformat(),sources=state))
    print('Calendar',len(items),{src:s['ok'] for src,s in state.items()})


def write_calendar(body):
    FILE.parent.mkdir(parents=True,exist_ok=True)
    tmp=FILE.with_suffix('.tmp-'+str(os.getpid()))
    body['items'].sort(key=lambda x:(x['iso'],x['id']))
    tmp.write_text(json.dumps(body,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    tmp.replace(FILE)


if __name__=='__main__':
    main()
