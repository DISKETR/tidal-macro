"""Public RSS ingestion. A failed feed never overwrites a good cache."""
import os,sys,subprocess,re,json,html,datetime as dt,email.utils,urllib.request,xml.etree.ElementTree as ET,time,concurrent.futures,traceback
from pathlib import Path
import unicodedata
from html.parser import HTMLParser
from zoneinfo import ZoneInfo
from urllib.parse import urlparse, quote_plus, unquote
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

# This archive is independent of the homepage RSS list and its freshness.
# Fixed fetch endpoints and separate outbound article allowlists.
def nvda_wire(window):
 query='NVIDIA (site:reuters.com OR site:bloomberg.com OR site:cnbc.com OR site:wsj.com OR site:ft.com) '
 return 'https://news.google.com/rss/search?q='+quote_plus(query+window)+'&hl=en-US&gl=US&ceid=US:en'


NVDA_FR = 'https://www.federalregister.gov/api/v1/'
NVDA_SOURCES = {
 'nvidia': 'https://investor.nvidia.com/rss/pressrelease.aspx',
 'blog': 'https://blogs.nvidia.com/feed/',
 'media': 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=NVDA&region=US&lang=en-US',
 'wire': nvda_wire('when:21d'),
 'policy': NVDA_FR+'documents.json?conditions%5Bagencies%5D%5B%5D=industry-and-security-bureau&per_page=20&order=newest',
 'micron': 'https://investors.micron.com/rss/pressrelease.aspx',
 'sk': 'https://news.skhynix.com/en/feed/',
 'arm': 'https://newsroom.arm.com/feed',
}
NVDA_LINKS = {
 'nvidia': ('https://investor.nvidia.com/news/press-release-details/',),
 'blog': ('https://blogs.nvidia.com/blog/',),
 'media': ('https://finance.yahoo.com/news/',),
 'wire': ('https://news.google.com/rss/articles/',),
 'policy': ('https://www.federalregister.gov/public-inspection/', 'https://www.federalregister.gov/documents/'),
 'micron': ('https://investors.micron.com/news/press-release/',),
 'sk': ('https://news.skhynix.com/en/',),
 'arm': ('https://newsroom.arm.com/blog/', 'https://newsroom.arm.com/news/'),
}
NVDA_PRESS = {
 'Reuters':'https://www.reuters.com', 'Bloomberg.com':'https://www.bloomberg.com',
 'CNBC':'https://www.cnbc.com', 'WSJ':'https://www.wsj.com', 'Financial Times':'https://www.ft.com',
 'AP News':'https://apnews.com', 'Yahoo Finance':'https://finance.yahoo.com',
 "Tom's Hardware":'https://www.tomshardware.com',
}
NVDA_TOPIC = re.compile(r'\b(?:Nvidia|NVDA|Blackwell|Rubin|H[12]00|HBM[0-9a-z]*|AI chip[s]?|AI export controls?)\b',re.I)
NVDA_POLICY = re.compile(r'\b(?:Nvidia|export controls?|entity list|advanced computing|semiconductors?|chips?|GPU|data centers?)\b',re.I)
NVDA_UTC = dt.timezone.utc
# Same exclusions as the public snapshot gate. Apply them before retaining
# a headline or link, including public slugs which resemble credentials.
NVDA_PRIVATE = re.compile(
 r'/(?:Users|private|Volumes|home)/|file:|localhost|127\.0\.0\.1|'
 r'btc\.mp4|/api/clip|transcript\.(?:json|srt|txt)|trades\.json|thank[u]crypto|熬鹰|'
 r'-----BEGIN [^\n]*KEY|gh[pousr]_[\w-]{12,}|github_pat_|(?<![a-z0-9])sk-[\w-]{14,}|'
 r'Bearer\s+[\w.-]{8,}|(?:api[_-]?key|password|secret|token)\s*(?:=|:\s*[-\w.]{12,})', re.I)


def nvda_clock():
 return dt.datetime.now(NVDA_UTC).strftime('%Y-%m-%dT%H:%M:%SZ')


def nvda_time(value):
 if isinstance(value,str) and re.fullmatch(r'20[2-9][0-9]-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z',value):
  try:
   dt.datetime.fromisoformat(value[:-1])
   return True
  except ValueError: pass
 return False


def nvda_url(source, url):
 if not isinstance(url,str) or len(url)>1500 or NVDA_PRIVATE.search(url): return False
 prefix=next((p for p in NVDA_LINKS[source] if url.startswith(p)),None)
 if not prefix: return False
 path=url[len(prefix):]
 if source=='wire': return bool(re.fullmatch('[A-Za-z0-9_-]+',path))
 return bool(re.fullmatch('[a-zA-Z0-9._~/-]+',path)) and not any(
  seg in ('','.','..') for seg in path.removesuffix('/').split('/'))


def nvda_title(title):
 return (isinstance(title,str) and 1<=len(title)<=300 and title==title.strip()
         and not NVDA_PRIVATE.search(unquote(title)) and not re.search(r'[<>]|://',title) and not any(
          unicodedata.category(c) in ('Cc','Cf','Cs','Zl','Zp') for c in title))


NVDA_QUARTERS=('First','Second','Third','Fourth')


def nvda_quarter(item):
 # NVIDIA's Q1-Q3 releases are in the calendar year before the fiscal year.
 if item['source']!='nvidia' or not nvda_time(item['iso']): return None
 match=re.fullmatch(r'NVIDIA Announces Financial Results for (First|Second|Third|Fourth) Quarter( and)? Fiscal (20[0-9]{2})',
                    item['title'])
 if not match or (match[2] and match[1]!='Fourth'): return None
 quarter=NVDA_QUARTERS.index(match[1])+1
 year=int(match[3])
 try:
  published=dt.datetime.fromisoformat(item['iso'][:-1]+'+00:00').astimezone(ZoneInfo('America/New_York'))
 except KeyError: return None  # Missing system time zone data: keep only the title.
 if published.year!=year-(quarter!=4) or published.month!=(5,8,11,2)[quarter-1]: return None
 prefix=NVDA_LINKS['nvidia'][0]+str(published.year)+'/'+item['title'].replace(' ','-')+'/'
 if item['url'] not in (prefix,prefix+'default.aspx'): return None
 return quarter,year,published.date()


def nvda_valid_facts(facts):
 if not isinstance(facts,dict) or set(facts) not in (
    {'revenueM','yoyPct'},{'revenueM','yoyPct','outlookM'}): return False
 for key,value in facts.items():
  low,high=(-100,10000) if key=='yoyPct' else (1,10000000)
  if type(value) is not int or not low<=value<=high: return False
 return True


class NvdaRelease(HTMLParser):
 def __init__(self):
  super().__init__()
  self.parts=[]
  self.ignore=None

 def handle_starttag(self,tag,attrs):
  if not self.ignore and tag in ('script','style','template','noscript'): self.ignore=tag

 def handle_endtag(self,tag):
  if tag==self.ignore: self.ignore=None

 def handle_data(self,data):
  if not self.ignore: self.parts.append(data)


def nvda_facts(item,body,*,article=False):
 period=nvda_quarter(item)
 if not period or not body or len(body)>1_000_000: return None
 quarter,year,published=period
 parser=NvdaRelease()
 parser.feed(body)
 parser.close()
 text=' '.join(' '.join(parser.parts).split())
 if article:
  month=('January','February','March','April','May','June','July','August','September','October','November','December')
  heading=f"{item['title']} {month[published.month-1]} {published.day}, {published.year}"
  if text.count(heading)!=1: return None
  text=text.split(heading,1)[1]

 # Match the GAAP summary's current, sequential and year-ago columns.
 # Its rounded billions alone cannot establish exact millions.
 summary=f'Q{quarter} Fiscal {year} Summary'
 if text.count(summary)!=1: return None
 previous=quarter-1 or 4
 columns=f'Q{quarter} FY{year%100:02} Q{previous} FY{(year-(quarter==1))%100:02} Q{quarter} FY{(year-1)%100:02}'
 amount=r'\$ ?([1-9][0-9]{0,2}(?:,[0-9]{3}){1,2})'
 for unit,cell in [('billions',r'\$ ?([0-9]{1,4}\.[0-9])'),('millions',amount)]:
  gaap=re.search(re.escape(summary+' GAAP ($ in '+unit+', except earnings per share) '+columns)+
                 r' Q/Q\*? Y/Y\*? Revenue '+' '.join([cell]*3)+
                 r' (?:-?[0-9]{1,5}|\([0-9]{1,5}\)) ?% (-?[0-9]{1,5}) ?% Gross margin',text)
  if gaap: break
 else: return None
 statement='NVIDIA CORPORATION CONDENSED CONSOLIDATED STATEMENTS OF INCOME (In millions, except per share data) (Unaudited) Three Months Ended'
 if text.count(statement)!=1: return None
 tail=text.split(statement,1)[1][:600]
 month=('April','July','October','January')[quarter-1]
 end_year=published.year
 day=month+(r' (?:[1-9]|[12][0-9]|30),' if quarter==1 else r' (?:[1-9]|[12][0-9]|3[01]),')
 dates=f'{day} {day}'
 years=f'{end_year} {end_year-1}'
 extra=('','Six Months Ended ','Nine Months Ended ','Twelve Months Ended ')[quarter-1]
 header=extra+dates+(' '+dates if extra else '')+' '+years+(' '+years if extra else '')
 revenue=re.match(' '+header+' Revenue '+amount+' '+amount+(' '+amount+' '+amount if extra else '')+' Cost of revenue ',tail)
 if not revenue: return None
 current,prior=(int(v.replace(',','')) for v in revenue.groups()[:2])
 yoy=int(gaap[4])
 for exact,reported in ((current,gaap[1]),(prior,gaap[3])):
  if unit=='billions':
   if (exact+50)//100!=int(reported.replace('.','')): return None
  elif exact!=int(reported.replace(',','')): return None
 if abs((current-prior)*100-yoy*prior)*2>=prior: return None
 facts=dict(revenueM=current,yoyPct=yoy)
 following=NVDA_QUARTERS[quarter%4].lower()
 guidance=re.findall(r"Outlook NVIDIA[’']s outlook for the "+following+' quarter of fiscal '+str(year+(quarter==4))+
                     r'(?:, which includes an additional week,)? is as follows: Revenue is expected to be '
                     r'\$ ?([1-9][0-9]{0,3})(?:\.([0-9]{1,3}))? billion, plus or minus [1-9][0-9]?(?:\.[0-9])?%\.',text)
 if len(guidance)==1 and text.count('Revenue is expected to be')==1:
  whole,fraction=guidance[0]
  facts['outlookM']=int(whole+fraction.ljust(3,'0'))
 return facts if nvda_valid_facts(facts) else None


def nvda_item(source,iso,title,url,facts=None):
 if not nvda_time(iso) or not nvda_title(title) or not nvda_url(source,url): return None
 headline,_,publisher=title.rpartition(' - ')
 if source=='wire' and (not headline.strip() or publisher not in NVDA_PRESS): return None
 if source in ('wire','media') and not NVDA_TOPIC.search(title): return None
 if source=='policy' and not NVDA_POLICY.search(title): return None
 item=dict(source=source,iso=iso,title=title,url=url)
 if nvda_valid_facts(facts) and nvda_quarter(item): item['facts']=facts
 return item


class NoNvdaRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args): return None


def nvda_read(url):
 req=urllib.request.Request(url,headers={'User-Agent':'MacroLens/1.0 RSS Reader'})
 with urllib.request.build_opener(NoNvdaRedirect()).open(req,timeout=5) as response:
  if response.geturl()!=url or response.status!=200 or 'Content-Range' in response.headers:
   raise ValueError('unexpected response')
  raw=response.read(1_000_001)
  if len(raw)>1_000_000 or not raw: raise ValueError('feed length')
  return raw.decode('utf-8-sig')


def nvda_rss(source,text):
 if re.search(r'<!DOCTYPE|<!ENTITY',text,re.I): raise ValueError('unsupported XML')
 root=ET.fromstring(text)
 rows=root.findall('./channel/item')
 if root.tag!='rss' or not rows or len(rows)>200: raise ValueError('invalid RSS')
 out=[]
 dated=False
 for node in rows:
  if any(len(node.findall(key))!=1 or len(node.find(key)) for key in ('pubDate','title','link')): continue
  pub=node.findtext('pubDate')
  if not re.search(r'\d{1,2}:\d{2}:\d{2} (?:GMT|UTC|[+-](?:[01]\d|2[0-3])[0-5]\d)$',pub): continue
  try:
   stamp=email.utils.parsedate_to_datetime(pub)
   if stamp.tzinfo is None: continue
   iso=stamp.astimezone(NVDA_UTC).strftime('%Y-%m-%dT%H:%M:%SZ')
  except (ValueError,TypeError,OverflowError): continue
  if not nvda_time(iso): continue
  dated=True
  title=html.unescape(node.findtext('title')).strip(' ')
  url=node.findtext('link')
  if source=='wire':
   publisher=node.find('source')
   name=node.findtext('source')
   if (len(node.findall('source'))!=1 or name not in NVDA_PRESS or
       publisher.get('url')!=NVDA_PRESS[name] or not title.endswith(' - '+name)): continue
   url=url.removesuffix('?oc=5')
  if source=='media':
   url=url.removesuffix('?.tsrc=rss')
  if source=='micron' and url.startswith('http://investors.micron.com/news/press-release/'):
   url='https:'+url[5:]
  item=nvda_item(source,iso,title,url)
  if item and nvda_quarter(item) and iso<=nvda_clock() and len(node.findall('description'))==1:
   try:
    facts=nvda_facts(item,node.findtext('description'))
    if facts: item['facts']=facts
   except Exception as ex: print('NVDA results RSS',type(ex).__name__,file=sys.stderr)
  if item: out.append(item)
 if not dated: raise ValueError('missing publication times')
 return out


def nvda_policy(text):
 # The gazette publication date alone cannot identify a trading session.
 # Use only the *public inspection* version and its own title and filing time.
 def bis(row):
  return any(a.get('slug')=='industry-and-security-bureau' for a in row['agencies'])
 docs=json.loads(text)['results']
 if not isinstance(docs,list) or len(docs)>20: raise ValueError('invalid document list')
 ids=[d['document_number'] for d in docs if bis(d)]
 if not ids: return []
 if len(set(ids))!=len(ids) or not all(re.fullmatch('[0-9]{4}-[0-9]{5}',i) for i in ids):
  raise ValueError('invalid document ID')
 data=json.loads(nvda_read(NVDA_FR+'public-inspection-documents/'+','.join(ids)+'.json'))
 rows=[data] if len(ids)==1 else data['results']
 if not isinstance(rows,list) or len(rows)!=len(ids) or {r['document_number'] for r in rows}!=set(ids):
  raise ValueError('incomplete inspection result')
 out=[]
 for row in rows:
  url=row.get('html_url') or ''
  if not bis(row) or not url.startswith(NVDA_LINKS['policy'][0]+row['document_number']+'/'): continue
  filed=row.get('filed_at')
  if not isinstance(filed,str) or not re.fullmatch(
     r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.0+)?(?:Z|[+-][0-9]{2}:[0-5][0-9])',filed): continue
  stamp=dt.datetime.fromisoformat(filed.replace('Z','+00:00'))
  if stamp.tzinfo is None or stamp.microsecond: continue
  iso=stamp.astimezone(NVDA_UTC).strftime('%Y-%m-%dT%H:%M:%SZ')
  item=nvda_item('policy',iso,(row.get('title') or '').strip(' '),url)
  if item: out.append(item)
 return out


def nvda_source(source):
 text=nvda_read(NVDA_SOURCES[source])
 return nvda_policy(text) if source=='policy' else nvda_rss(source,text)


def nvda_enrich(rows,previous):
 # One official release at most. No arbitrary RSS link is opened. Reuse
 # verified facts and retry a missing table at most once per UTC date.
 at=nvda_clock()
 for row in sorted(rows,key=lambda r:r['iso'],reverse=True):
  if row['iso']>at or not nvda_quarter(row): continue
  if 'facts' in row: return
  for cached in previous['items']:
   if all(cached[k]==row[k] for k in ('source','title','iso','url')):
    if 'facts' in cached:
     row['facts']=cached['facts']
     return
    if previous['sources']['nvidia']['at'][:10]==at[:10]: return
  try:
   facts=nvda_facts(row,nvda_read(row['url']),article=True)
   if facts: row['facts']=facts
  except Exception as ex: print('NVDA results HTML',type(ex).__name__,file=sys.stderr)
  return


def nvda_poll(source, previous):
 rows=nvda_source(source)
 if source=='nvidia': nvda_enrich(rows,previous)
 # A busy week can exhaust Google's result limit. Backfill only on first
 # collection. Failure here does not invalidate the current RSS response.
 if source=='wire' and not previous['sources']['wire']['at']:
  today=dt.datetime.now(NVDA_UTC).date()
  start=today-dt.timedelta(days=21)
  for days in (6,10):
   end=today-dt.timedelta(days=days)
   try:
    rows.extend(nvda_rss('wire',nvda_read(nvda_wire(f'after:{start} before:{end}'))))
   except Exception as ex:
    print('NVDA wire backfill',type(ex).__name__,file=sys.stderr)
    break
 return nvda_clock(),rows


# Separate links can describe identical rating actions before and after a
# reversal. Only nvdaEvidence has the agency timeline and 36-hour window.
NVDA_AGENCY=r"(?:s&p(?: global ratings)?|moody's(?: ratings)?|fitch(?: ratings)?)"
NVDA_ISSUER=r"nvidia(?:'s)? (?:issuer |long-term issuer )?credit rating"
NVDA_CREDIT_ACTION=re.compile(
 rf"(?:{NVDA_AGENCY} (?:cuts|lowers|downgrades|raises|upgrades|lifts) {NVDA_ISSUER}"
 rf"|{NVDA_ISSUER} (?:cut|lowered|downgraded|raised|upgraded) by {NVDA_AGENCY}"
 rf"|{NVDA_AGENCY} downgrades nvidia by one notch)(?: (?:on|amid) .+)?\.?")


def nvda_credit_article(source,title):
 if source not in ('media','wire'): return False
 text=title.replace('’',"'").replace('‘',"'")
 text=re.sub(r'\bnvidia (?:corporation |corp\.? )?\((?:nasdaq: *)?nvda\)|\bnvda\b','nvidia',text)
 return bool(NVDA_CREDIT_ACTION.fullmatch(text))


def nvda_merge(old, received, checked):
 # Validate old rows against the *old* success clock, never a later poll.
 cache=old.get('nvda')
 cache=cache if isinstance(cache,dict) else {}
 previous=cache.get('sources')
 previous=previous if isinstance(previous,dict) else {}
 prior=old.get('checked')
 if isinstance(prior,str) and prior.endswith('+00:00'): prior=prior[:-6]+'Z'
 sources={}
 items=[]
 def retain(row,source,until):
  if not until or not isinstance(row,dict) or row.get('source')!=source: return
  item=nvda_item(source,row.get('iso'),row.get('title'),row.get('url'),row.get('facts'))
  if item and item['iso']<=until: items.append(item)

 for source in NVDA_SOURCES:
  status=previous.get(source)
  at=status.get('at') if isinstance(status,dict) else None
  if not (nvda_time(prior) and nvda_time(at) and at<=prior and at<=checked
          and type(status.get('ok')) is bool): at=None
  sources[source]=dict(ok=False,at=at)
 cached=cache.get('items')
 if isinstance(cached,list) and len(cached)<=360:
  for row in cached:
   key=row.get('source') if isinstance(row,dict) else None
   if isinstance(key,str) and key in sources: retain(row,key,sources[key]['at'])
 for source,(at,rows) in received.items():
  if not nvda_time(at) or not (sources[source]['at'] or '')<=at<=checked: continue
  sources[source]=dict(ok=True,at=at)
  for row in rows: retain(row,source,at)

 # Keep the earliest known publication on a reused URL or syndicated title.
 # Reserve room for less frequent primary sources in the rolling archive.
 urls,titles=set(),set()
 unique=[]
 for row in sorted(items,key=lambda r:(r['iso'],r['url'],'facts' not in r)):
  title=row['title'].casefold()
  if row['source']=='wire': title=title.rpartition(' - ')[0]
  key=(row['source'],' '.join(title.split()))
  duplicate=row['url'] in urls or (key in titles and not nvda_credit_article(*key))
  urls.add(row['url'])
  titles.add(key)
  if not duplicate: unique.append(row)
 result=[]
 media_count=0
 for row in reversed(unique):
  key=row['source']
  if key in ('media','wire'):
   if media_count>=230: continue
   media_count+=1
  result.append(row)
  if len(result)==360: break
 return dict(sources=sources,items=result)


def nvda_refresh(old):
 received={}
 previous=nvda_merge(old,{},nvda_clock())
 pool=concurrent.futures.ThreadPoolExecutor(len(NVDA_SOURCES))
 try:
  jobs={pool.submit(nvda_poll,key,previous):key for key in NVDA_SOURCES}
  done,_=concurrent.futures.wait(jobs,timeout=15)
  for task in done:
   try: received[jobs[task]]=task.result()
   except Exception as ex: print('NVDA',jobs[task],type(ex).__name__,file=sys.stderr)
 finally:
  pool.shutdown(wait=False,cancel_futures=True)
 return nvda_merge(old,received,nvda_clock())


def save(p,data):
 p.parent.mkdir(parents=True,exist_ok=True)
 tmp=p.with_suffix('.tmp-'+str(os.getpid()));tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(', ',':')),encoding='utf8');tmp.replace(p)
def news(*,include_nvda=None):
 # Both the CLI and Mac collector_entry.py execute this file as __main__.
 if include_nvda is None: include_nvda=__name__=='__main__'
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
 result=dict(items=rows,sources=state)
 if include_nvda and '--seed' not in sys.argv:
  try: result['nvda']=nvda_refresh(old)
  except Exception as ex:
   print('NVDA',type(ex).__name__,file=sys.stderr)
   result['nvda']=nvda_merge(old,{},nvda_clock())
 elif 'nvda' in old:
  result['nvda']=nvda_merge(old,{},nvda_clock())
 result['checked']=now()
 save(file,result)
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
