"""Official BEA and regular FOMC calendars. No consensus or result inferred."""
import argparse
import datetime as dt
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
MONTHS = 'January February March April May June July August September October November December'.split()
FIRST = '2026-12-13'
TTL = dt.timedelta(hours=12)


def event(time, topic, title, score, before):
    iso = time.astimezone(UTC).strftime('%Y-%m-%dT%H:%MZ')
    return dict(id='auto-'+topic+'-'+iso[:10], iso=iso, topic=topic, title=title, score=score,
                before=before, source='美联储' if topic=='fed' else 'BEA',
                url=FOMC if topic=='fed' else BEA)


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
    args=parser.parse_args()
    now=dt.datetime.now(UTC).replace(microsecond=0)
    old=json.loads(FILE.read_text(encoding='utf8')) if FILE.exists() else {'sources':{},'items':[]}
    state=old['sources']
    items=[]
    changed=False
    for src, url, parse, seed in [('BEA',BEA+'/ics/online-calendar-subscription.ics',bea_calendar,'bea.ics'),
                                  ('美联储',FOMC,fed_calendar,'fedcal.ics')]:
        prev=state.get(src,{})
        rows=[x for x in old['items'] if x['source']==src]
        if not (args.force or args.seed) and rows and prev.get('ok') and prev.get('at'):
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
                    raw=f.read(3000001)
                    if len(raw)>3000000:
                        raise ValueError('response too large')
                    data=raw.decode('utf-8-sig')
            fresh=list(parse(data))
            if not fresh or len(set(x['id'] for x in fresh))!=len(fresh):
                raise ValueError('empty or ambiguous calendar')
            rows=fresh
            state[src]=dict(ok=True,at=now.isoformat(),count=len(rows),url=url)
        except Exception as e:
            state[src]=dict(prev,ok=False,url=url,error=type(e).__name__,count=len(rows))
        items.extend(rows)
    if changed:
        FILE.parent.mkdir(parents=True,exist_ok=True)
        tmp=FILE.with_suffix('.tmp-'+str(os.getpid()))
        body=dict(items=sorted(items,key=lambda x:(x['iso'],x['id'])),checked=now.isoformat(),sources=state)
        tmp.write_text(json.dumps(body,ensure_ascii=False,separators=(',',':')),encoding='utf8')
        tmp.replace(FILE)
    print('Calendar',len(items),{src:s['ok'] for src,s in state.items()})


if __name__=='__main__':
    main()
