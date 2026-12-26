"""Public RSS ingestion. A failed feed never overwrites a good cache."""
import os,sys,subprocess,re,json,html,datetime as dt,email.utils,urllib.request,xml.etree.ElementTree as ET,time,concurrent.futures,traceback
from pathlib import Path
from urllib.parse import urlparse
BASE=Path(__file__).resolve().parent
OUT=BASE.parent/'public/store'
FEEDS={
'fed':('美联储', 'https://www.federalreserve.gov/feeds/press_all.xml'),
'speech':('联储讲话', 'https://www.federalreserve.gov/feeds/speeches.xml'),
'bls':('BLS', 'https://www.bls.gov/feed/bls_latest.rss'),
'bea':('BEA', 'https://apps.bea.gov/rss/rss.xml'),
'crypto':('CoinDesk', 'https://www.coindesk.com/arc/outboundfeeds/rss/'),
'sec':('SEC', 'https://www.sec.gov/news/pressreleases.rss'),
'ecb':('欧洲央行', 'https://www.ecb.europa.eu/rss/press.html')}
# Also applied when reading older caches / Mac snapshots in the app and report.
# A standalone feed copy can still emit legacy tags. The two consumers
# re-check the original headline even when the feed has no rules file.
rules_file=BASE.parent/'lib/headline-rules.json'
# Match JS word boundaries for ASCII tickers beside punctuation or Chinese.
rules=json.loads(rules_file.read_text(encoding='utf8')) if rules_file.is_file() else []
headline_rules=[(re.compile(rule['pattern'],re.I|re.ASCII),rule['topic'],rule['score'])
                for rule in rules if not rule.get('fallback')]
# Standalone RSS copies without the shared file retain the legacy priorities.
topics=[(r['pattern'],r['topic'],r['score']) for r in rules if r.get('fallback')] or [
 ('fomc statement|interest rate decision|rate cut|rate hike|monetary policy decision', 'fed',5),
 ('release economic projections from','dots',5),
 ('consumer price index','cpi',5),('personal income and outlays','pce',5),('producer price index','ppi',5),
 ('employment situation|nonfarm payroll|non-farm payroll','jobs',5),('jolts|job openings','jolts',4),
 ('by county|by state|for the commonwealth|for puerto rico','gdp',2),
 ('gross domestic product|^gdp','gdp',4), ('international trade','trade',4),
 ('bitcoin etf|spot etf|etf inflow|etf outflow','etf',4),
 (r"\b(?:mstr|microstrategy)\b|(?:^|\bsaylor['’]s\s+|[“\"‘:–—]\s*)strategy(?: inc\.?)?\s+"
  r"(?:buys|sells|raises)\s+(?:(?:back|more|another|additional|its|some|new|an|a|the|up to|nearly|over|about|preferred|common)\s+){0,4}"
  r"(?:[$€£]\s*[0-9]|(?:[0-9][0-9,.]*\s+(?:more\s+)?)?(?:bitcoins?|btc|shares|stock|notes|funds|capital|cash|debt|bonds|strc)\b)",'mstr',4),
 ('fomc minutes|minutes of the federal open market','minutes',4),
 ('treasury|liquidity|repurchase','liquidity',3),
 (r'\b(?:bitcoins?|stablecoins?|crypto|ethereum|defi)\b','btc',3),
 ('monetary policy|interest rate|inflation|labor market|economic outlook|financial stability','speech',3)]
def classify(name,title):
 for pattern,topic,score in headline_rules:
  if pattern.search(title):return topic,score
 if name=='speech':return 'speech',3
 if name=='ecb':return 'ecb',4 if 'monetary policy decisions' in title.lower() else 2
 if name=='sec':return 'sec',3 if re.search(r'\b(?:crypto(?:currency|currencies)?|bitcoin|digital assets?|ether|ethereum|stablecoins?)\b',title,re.I|re.ASCII) else 1
 return next(((k,s) for pattern,k,s in topics if re.search(pattern,title,re.I|re.ASCII)),('other',2 if name in ['bea','crypto'] else 1))
labels={
'FOMC statement':'美联储公布议息声明', 'economic projections from':'美联储发布经济与利率预测',
'Continuous Improvement in Financial Stability':'库克谈金融稳定分析的改进', 'Modernizing Banking Supervision':'鲍曼谈银行监管现代化', 'The U.S. Economy in Global':'库克从全球视角谈美国经济', 'to modernize the regulatory capital':'美国监管机构公布银行资本框架新规', 'U.S. International Trade in Goods':'美国公布商品与服务贸易统计', 'Real Personal Consumption Expenditures by State':'美国公布分州实际消费与收入数据', 'GDP by County':'美国公布各县 GDP 和个人收入', 'Bamboo freezes withdrawals':'澳大利亚加密应用 Bamboo 暂停提款', 'Darwinian market':'评论｜美联储政策如何改变市场竞争', 'Bitcoin rebounds toward':'比特币反弹，市场关注周线能否止跌', 'DeFi protocol collected':'DeFi 协议受攻击，存款损失与费用引发关注', 'Onchain perps':'评论｜链上永续合约增长的流动性风险', 'SEC Proposes Amendments to Reduce':'SEC 提议简化证券借贷报告规则', 'Bank resilience in the age':'欧洲央行谈 AI 时代银行韧性与加密技术风险'}
def now():return dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')
def clean(s):return ' '.join(re.sub('<[^>]+>', ' ',html.unescape(s or '')).split()).strip()
def one(name):
 src,url=FEEDS[name]
 if '--seed' in sys.argv: raw=(Path(sys.argv[sys.argv.index('--seed')+1])/(name+'.raw')).read_bytes()
 else:
  with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'MacroLens/1.0 RSS Reader'}),timeout=14) as r: raw=r.read(3000000)
 rows=[]
 for x in ET.fromstring(raw).findall('.//item')[:32]:
  title=clean(x.findtext('title'));link=clean(x.findtext('link'));pub=x.findtext('pubDate')
  if not (pub and title and urlparse(link).scheme in ['http', 'https']):continue
  try: stamp=email.utils.parsedate_to_datetime(pub).astimezone(dt.timezone.utc).isoformat()
  except Exception:continue
  topic,score=classify(name,title)
  cn=next((v for k,v in labels.items() if k.lower() in title.lower()),title)
  if 'FOMC statement' in title: cn='美联储公布议息声明'
  rows.append(dict(title=cn,raw=title,source=src,url=link,iso=stamp,topic=topic,score=score))
 if not rows:raise ValueError('empty feed')
 return rows
def save(p,data):
 p.parent.mkdir(parents=True,exist_ok=True)
 tmp=p.with_suffix('.tmp-'+str(os.getpid()));tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(', ',':')),encoding='utf8');tmp.replace(p)
def news():
 file=OUT/'news.json'
 old=json.loads(file.read_text()) if file.exists() else {'items':[],'sources':{}}
 # A feed failure or a short RSS window leaves older URLs in the rolling
 # cache. Review their originals too, without changing titles or timestamps.
 by_source={label:name for name,(label,_) in FEEDS.items()}
 seen={}
 for row in old['items']:
  name=by_source.get(row.get('source'))
  raw=row.get('raw')
  title=(raw.strip() if isinstance(raw,str) else '') or row.get('title')
  if name and isinstance(title,str) and title.strip() and (rules or row.get('topic')=='mstr'):
   topic,score=classify(name,title.strip())
   row=dict(row,topic=topic,score=score)
  seen[row['url']]=row
 state=old['sources']
 with concurrent.futures.ThreadPoolExecutor(7) as pool:
  for task,name in [(pool.submit(one,k),k) for k in FEEDS]:
   label,url=FEEDS[name]
   try:
    data=task.result();state[label]=dict(ok=True,at=now(),url=url,count=len(data));seen.update({x['url']:x for x in data})
   except Exception as ex:
    state[label]=dict(state.get(label,{}),ok=False,url=url,error=type(ex).__name__)
 rows=sorted(seen.values(),key=lambda x:x['iso'],reverse=True)[:1200]
 save(file,dict(items=rows,sources=state,checked=now()))
 print('RSS',len(rows),'items',sum(bool(s['ok']) for s in state.values()),'feeds',flush=True)
def main():
 count=0
 while True:
  try:
   news()
   if '--seed' not in sys.argv and '--news-only' not in sys.argv:
    try:subprocess.run([sys.executable,str(BASE/"calendar_feed.py")],timeout=60,check=True)
    except Exception:traceback.print_exc()
    try:subprocess.run([sys.executable,str(BASE/'market.py')],timeout=240,check=True)
    except Exception:print('行情刷新失败，保留已有快照',file=sys.stderr)
   if (OUT/'market.json').exists() and (BASE.parent/'scripts/report.mjs').exists():
    node=['node']
    if (BASE.parent/'.env.local').is_file():node.append('--env-file=.env.local')
    subprocess.run([*node,'--experimental-strip-types','scripts/report.mjs'],cwd=BASE.parent,timeout=120,check=True)
  except Exception:
   traceback.print_exc()
   if '--watch' not in sys.argv:raise SystemExit(1)
  if '--watch' not in sys.argv:break
  count+=1;time.sleep(900)
if __name__=='__main__':main()
