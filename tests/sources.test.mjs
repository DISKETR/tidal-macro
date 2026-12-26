import assert from 'node:assert/strict'
import test from 'node:test'
import raw from '../public/store/market.json' with {type:'json'}
import seed from '../public/store/report.json' with {type:'json'}
import {
  cmDocs,fedMirror,fedOfficial,formerOkx,oiDocs,sourceCategory,sourceHost,safeSource,marketSource,
  validSourceProof,frozenSource,legacyReportReference,sourceIsoUTC,sourceStamp,fedDistribution,netflowInputs,netflowReconciliation
} from '../lib/sourceRecords.js'
import {issueRecord,selectArchive} from '../ui/evidence.js'
import {createReader,createReportViewState,readPublishedReport} from '../ui/refresh.js'
import {publicationAt,storeFixture,storedPublication} from './storeFixture.mjs'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {atlas} from '../content/atlas.ts'
import {readMarketSeries} from '../ui/market.js'

const issued=Date.parse(seed.reports[0].created), batch=sourceStamp(raw.asOf)
const clone=()=>structuredClone(raw)
export const codes={mvrv:'CapMVRVCur',addresses:'AdrActCnt',btcSupply:'SplyCur',exchange:'SplyExNtv',
  issuance:'IssTotNtv',transactions:'TxCnt',fees:'FeeTotNtv',inflow:'FlowInExNtv',outflow:'FlowOutExNtv',
  netflow:'FlowInExNtv,FlowOutExNtv'}

test('the ten Coin Metrics series identify exact definitions, collection and the same UTC date, not replacement values',()=>{
  for (const [id,code] of Object.entries(codes)) {
    const s=raw.series[id], guide=marketSource(id,s)
    assert.equal(guide.code,code,id)
    assert.equal(guide.unit,s.unit,id)
    assert.deepEqual(guide.raw,s.points.at(-1),id)
    assert.equal(new URL(guide.url).searchParams.get('metrics'),code,id)
    assert.equal(sourceHost(guide.url),'community-api.coinmetrics.io')
    assert.match(guide.title,/定义 · JSON/)
    assert.equal(guide.alternatives[0].url,cmDocs)
    assert.match(guide.alternatives[0].label,/可能需登录/)
    const observation=new URL(guide.alternatives[1].url)
    assert.equal(observation.searchParams.get('metrics'),code,id)
    assert.equal(observation.searchParams.get('assets'),'btc',id)
    assert.equal(observation.searchParams.get('start_time'),s.points.at(-1)[0],id)
    assert.equal(observation.searchParams.get('end_time'),s.points.at(-1)[0],id)
    assert.equal(marketSource(id,{...s,url:'https://unrelated.example'}),null)
    assert.equal(marketSource(id,{...s,unit:'美元'}),null)
    assert.equal(marketSource(id,{...s,source:'Coin Metrics'}),null)
  }
  const guide=marketSource('netflow',raw.series.netflow)
  assert.match(guide.note,/同一 UTC 日 FlowInExNtv（流入）− FlowOutExNtv（流出）/)
  const expected=netflowInputs(raw.series,guide.raw)
  assert(Math.abs(expected.inflow-expected.outflow-guide.raw[1])<1e-8)
  assert.equal(netflowInputs({...raw.series,inflow:null},guide.raw),null)
  const late={...raw.series,inflow:{...raw.series.inflow,retrievedAt:'2026-12-12T17:45:00Z'}}
  assert.equal(netflowInputs(late,guide.raw),null)
})

test('annotated Coin Metrics card requires a valid collected parent snapshot, without changing raw originals',()=>{
  const m=clone()
  const point=m.series.netflow.points.at(-1)
  const now=Date.parse('2026-12-12T17:40:00Z')
  assert(netflowInputs(m.series,point,now),'raw source has no annotated parent; writer checks it separately')
  const market=readMarketSeries(m)
  assert.equal(market.netflow.snapshotAt,m.asOf)
  assert.equal(market.netflow.retrievedAt,m.asOf)
  assert(netflowInputs(market,point,now),'equal derived and parent clocks are allowed')
  for (const asOf of ['2026-12-12T17:32:19.999Z','2026-12-12T17:40:00.001Z','2026-11-31T10:00:00Z','',undefined]) {
    const annotated=readMarketSeries({...m,asOf})
    assert(Object.hasOwn(annotated.netflow,'snapshotAt'))
    assert.equal(netflowInputs(annotated,point,now),null,String(asOf))
    assert.deepEqual(marketSource('netflow',annotated.netflow).raw,point,'keep the original unverified figure')
  }
  assert.deepEqual(m,raw)
})

test('decimal reconciliation covers exact ninth places and exponent spelling without inventing a residual',()=>{
  assert.match(netflowReconciliation(7.000000009,10.000000009,3),
    /快照原存净额 7.000000009 BTC；按已公布小数重算 7.000000009 BTC；重算减原存 0 BTC/)
  assert.match(netflowReconciliation(1e-8,1e-7,9e-8),
    /快照原存净额 1e-8 BTC；按已公布小数重算 0.00000001 BTC；重算减原存 0 BTC/)
  assert.match(netflowReconciliation(1e-8,1e-7,9.1e-8),
    /按已公布小数重算 0.000000009 BTC；重算减原存 -0.000000001 BTC/)
  assert.match(netflowReconciliation(1e-6,1e-7,9e-8),/差额超出核验容差/)
})

test('OKX source contracts independently identify aggregate BTC, account ratio and the single perpetual rate',()=>{
  const fact=marketSource('oi',raw.series.oi)
  assert.equal(fact.url,oiDocs)
  assert.match(fact.note,/交割合约与永续合约合计，不含期权或现货/)
  const endpoint=new URL(fact.alternatives[0].url)
  assert.equal(endpoint.pathname,'/api/v5/rubik/stat/contracts/open-interest-volume')
  assert.deepEqual(Object.fromEntries(endpoint.searchParams),{ccy:'BTC',period:'1D'})
  const lsr=marketSource('lsr',raw.series.lsr), funding=marketSource('funding',raw.series.funding)
  assert.match(lsr.url,/#trading-statistics-rest-api-get-long-short-ratio$/)
  assert.match(funding.url,/#public-data-rest-api-get-funding-rate-history$/)
  assert.match(funding.note,/realizedRate 为实收费率/)
  assert.match(funding.note,/预测字段 fundingRate/)
  assert.match(funding.note,/未逐点保留字段标识/)
  assert.doesNotMatch(funding.note,/最后已结算一期/)
  assert.equal(new URL(funding.alternatives[0].url).searchParams.get('instId'),'BTC-USDT-SWAP')
  assert.equal(fact.raw[1],raw.series.oi.points.at(-1)[1])
  assert.equal(marketSource('oi',raw.series.funding),null)
  assert.equal(marketSource('oi',{...raw.series.oi,url:formerOkx+'?different=1'}),null)
})

test('frozen records only accept reviewed names, exact link provenance, source clock, bounds and finite values',()=>{
  for (const [key,section] of [['oi',3],['netflow',3],['fedwatch',2]]) {
    const m=clone()
    const x=frozenSource(key,m,issued)
    assert.equal(frozenSource(key,m,batch-1),null,key)
    assert(validSourceProof(x,issued,section,batch),key)
    assert(!validSourceProof(x,issued,section,NaN),key)
    assert(!validSourceProof(x,issued,section,sourceStamp(x.proof.retrievedAt)-1),key)
    assert(validSourceProof(x,issued,section,sourceStamp(x.proof.retrievedAt)),key)
    assert(!validSourceProof(x,issued,section,issued+1),key)
    assert(!validSourceProof(x,issued,1,batch),key)
    for (const patch of [
      l=>l.url='https://example.invalid',l=>l.name='unverified',l=>l.proof.kind={toString:null},
      l=>l.proof.unexpected='other',l=>l.proof.retrievedAt='2026-12-13T01:00:00Z',
      l=>l.proof.retrievedAt='2026-11-31T00:00:00Z',l=>l.proof.cached='true'
    ]) {
      const y=structuredClone(x)
      patch(y)
      assert.equal(validSourceProof(y,issued,section,batch),false,key)
    }
    assert.deepEqual(m,raw)
  }
  assert.equal(sourceStamp('2026-12-15T24:00:00Z'),NaN)
  assert(!fedDistribution({...raw.fedwatch,cut:-1}))
  assert(!fedDistribution({...raw.fedwatch,cut:'0'}))
  assert(!fedDistribution({...raw.fedwatch,hike:8}))
  const m=clone()
  m.series.oi.points[0][0]='2026-12-13' // outside the signed two-point window
  m.errors={okxoi:'paused',fwpage:'timeout',ddpcm2:'timeout'}
  for (const key of ['oi','netflow','fedwatch']) assert.equal(frozenSource(key,m,issued).proof.cached,true)
  m.series.oi.points.at(-2)[1]=0
  assert.equal(frozenSource('oi',m,issued),null)
  m.series.inflow.points.pop()
  assert.equal(frozenSource('netflow',m,issued),null)
  m.fedwatch.meeting=m.fedwatch.date
  assert.equal(frozenSource('fedwatch',m,issued),null)
})

test('the announced source type describes a resource, not a claim that the host works',()=>{
  const checked={
    ['https://www.federalreserve.gov/feeds/press_all.xml']:'原始 RSS / XML',
    ['https://www.ecb.europa.eu/rss/press.html']:'原始 RSS / XML',
    ['https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics']:'日历订阅 · .ics',
    ['https://www.dol.gov/newsroom/releases/eta/eta20200402']:'官方公告',
    [cmDocs]:'指标文档 · 可能需登录',
    [oiDocs]:'官方接口文档',
    ['https://www.deribit.com/statistics/BTC/volatility-index']:'服务商数据页 · 非本期存档',
  }
  for(const [url,type] of Object.entries(checked)) assert.equal(sourceCategory(url),type)
  const withUserInfo=new URL('https://source.example/')
  withUserInfo.username='u'
  withUserInfo.password='p'
  for(const bad of ['javascript:alert(1)',withUserInfo.href,'https://wrong\\path/','']) {
    assert.equal(safeSource(bad),'')
    assert.equal(sourceHost(bad),'')
    assert.equal(sourceCategory(bad),'来源地址缺失')
  }
})
const shell=readFileSync('public/index.html','utf8')
const packaged=shell.split('/* TIDAL_UI_START */')[1].split('/* TIDAL_UI_END */')[0]
const dayOnly=seed.reports[0]
const readingClock=Date.parse('2026-12-16T03:00:00Z')

function legacyOI(report) {
  const row=report.sections[3].rows.find(r=>r.links.some(x=>x.url===formerOkx || x.url===oiDocs))
  assert(row)
  const link=row.links.find(x=>x.url===formerOkx || x.url===oiDocs)
  return {row,link}
}
function exportedByShippedBundle(rawIssue) {
  const tags=(node,props,...children)=>({node,props:props || {},children})
  const React={Fragment:'Fragment',createElement:tags,useEffect(){},useLayoutEffect(){},useRef:current=>({current}),
    useState:init=>[typeof init==='function'?init():init,()=>{}],useMemo:fn=>fn()}
  const value=[]
  const link={click(){},remove(){}}
  const context={URL,URLSearchParams,TextEncoder,Date,Blob,setTimeout(){},
    location:new URL('file:///tidal-macro/index.html'),history:{state:null},window:{},navigator:{onLine:false},
    document:{createElement(){return link},body:{appendChild(){}},querySelector(){return null}},
    fetch(){throw Error('legacy offline harness must not fetch')}}
  let views
  const start=shell.indexOf('function uj('), end=shell.indexOf('function ',start+12)
  assert(start>=0 && end>start)
  const exportReport=vm.runInNewContext(shell.slice(start,end)+';uj',{
    ...context,views:{legacyReportReference:(...args)=>views.legacyReportReference(...args)},
    URL:{createObjectURL(bl){value.push(bl);return 'blob:tidal-raw'},revokeObjectURL(){}},
    Ve:t=>String(t),i0:t=>String(t),ly:i=>i+1,IR:(name,url)=>'['+name+']('+url+')',
  })
  const TidalUI=vm.runInNewContext(packaged+';TidalUI',context)
  views=TidalUI.createViews({React,indicators:atlas,links:{},events:TidalUI.events,Chart(){},pages:{},
    replay:{},ReportIcon(){},CalendarIcon(){},DownIcon(){},DownloadIcon(){},
    embeddedReports:[rawIssue],exportReport})
  const state={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
  const page=views.Report({selection:state,query:new URLSearchParams(issueRecord(rawIssue)).toString(),
    focus:rawIssue.day,go(){},now:readingClock})
  const walk=node=>Array.isArray(node)?node.flatMap(walk):node && typeof node==='object' ?
    [node,...walk(node.children || [])]:[]
  const buttons=walk(page).filter(n=>n.node==='button' && n.children.includes('导出 Markdown'))
  assert.equal(buttons.length,1)
  assert.equal(buttons[0].props['aria-describedby'],'report-reading-edition')
  buttons[0].props.onClick()
  assert.equal(value.length,1)
  assert.match(link.download,/市场日报-\d{4}-\d{2}-\d{2}\.md/)
  assert.equal(value[0].type,'text/markdown;charset=utf-8')
  return value[0]
}

test('the actual shipped download labels the read edition and legacy identity, preserves exact original and its reading provenance',async()=>{
  const r=structuredClone(dayOnly)
  const before=JSON.stringify(r)
  const {row,link}=legacyOI(r)
  const guide=legacyReportReference(link,3,row,r)
  assert.equal(guide.main.url,oiDocs)
  assert.match(guide.details.join(' '),/请以本期原文为准/)
  const blob=exportedByShippedBundle(r)
  const out=new TextDecoder('utf-8',{fatal:true}).decode(await (await blob).arrayBuffer())
  for(const token of [oiDocs,cmDocs,fedOfficial,fedMirror,formerOkx,sourceIsoUTC(r.asOf),
    '阅读版，可能含展示勘误','原始存档标识：'+issueRecord(r).hash,'仅标识原始存档，不校验本导出文件',
    '签发原链接',row.body]) assert(out.includes(token),token)
  assert.equal(JSON.stringify(r),before)
})

test('date-only report retains original article but rejects even well-shaped attached source proof',async()=>{
  const r=structuredClone(dayOnly)
  const {row,link}=legacyOI(r)
  const prior=row.body
  link.proof={kind:'oi',asOf:r.asOf,retrievedAt:r.asOf,cached:false,
    points:[['2026-12-11',321],['2026-12-12',987654321.25]]}
  const before=JSON.stringify(r)
  const ref=legacyReportReference(link,3,row,r)
  assert.match(ref.details.join(' '),/来源凭据未通过核验/)
  assert.doesNotMatch(ref.details.join(' '),/987654321\.25|最新源端时刻|本期固化证据/)
  const out=await (await exportedByShippedBundle(r)).text()
  assert(out.includes(prior))
  assert(out.includes(issueRecord(r).hash))
  assert.match(out,/来源凭据未通过核验/)
  assert.doesNotMatch(out,/987654321\.25|最新源端时刻|本期固化证据/)
  assert.equal(JSON.stringify(r),before)
})

test('legacy UTC labels represent the same instant, preserve source subsecond precision and admit no invalid date or zone',()=>{
  for (const [input,expected] of [
    ['2026-12-12T17:32:20Z','2026-12-12T17:32:20Z'],
    ['2026-12-13T01:32:20.000+08:00','2026-12-12T17:32:20.000Z'],
    ['2026-12-12T12:02:20.056234-05:30','2026-12-12T17:32:20.056234Z'],
    ['2026-12-12T17:32:20+00:00','2026-12-12T17:32:20Z'],
    ['2026-12-12T17:32:20-00:00','2026-12-12T17:32:20Z'],
    ['2026-11-31T12:00:00Z',''],['2026-12-12T24:00:00Z',''],
    ['2026-12-12T17:32:20',''],['2026-12-12T17:32:20+25:00',''],['',''],[undefined,'']
  ]) {
    assert.equal(sourceIsoUTC(input),expected,input)
    const r={...dayOnly,asOf:input}, {row,link}=legacyOI(r)
    const shown=legacyReportReference(link,3,row,r).details[0]
    if (expected) assert(shown.startsWith('行情批次（UTC）：'+expected+'。'),shown)
    else {assert.match(shown,/未收录有效时刻/);assert.doesNotMatch(shown,/UTC|1970|undefined/)}
  }
})

if (process.env.TIDAL_NAV_STORE) test('real #139 12/14 read-only corrections retain their exact original pin and are not passed off as原稿',async()=>{
  const parsed=JSON.parse(readFileSync(process.env.TIDAL_NAV_STORE+'/report.json'))
  const r=parsed.reports.find(x=>x.day==='2026-12-14')
  assert(r)
  assert.equal(issueRecord(r).hash,'ebe4ec5a235ebd23c1e7124d53ff3348b389166c06702ef0934c98833edb9cc9')
  const raw=JSON.stringify(r)
  const out=await (await exportedByShippedBundle(r)).text()
  assert(out.includes('公司清盘 · 仅收录标题，全文待核验'))
  assert(out.includes('阅读版，可能含展示勘误'))
  assert(out.includes('原始存档标识：'+issueRecord(r).hash))
  assert(out.includes('仅标识原始存档，不校验本导出文件'))
  assert.equal(JSON.stringify(r),raw)
})

if (process.env.TIDAL_Q30_HELD_ORIGINALS) test('each 12/16 original remains byte-identifiable and separately readable, never treated as one published two-issue directory',async()=>{
  const rows=JSON.parse(readFileSync(process.env.TIDAL_Q30_HELD_ORIGINALS))
  const expected=['23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9',
    'cbcb02de1aeaa7e9e067c38f7d6621b44532bad1dcf3c41f02e54dcad23db218']
  assert.deepEqual(rows.map(r=>issueRecord(r).hash),expected)
  for (const [i,r] of rows.entries()) {
    const before=JSON.stringify(r)
    const {row,link}=legacyOI(r)
    const ref=legacyReportReference(link,3,row,r)
    assert.equal(ref.main.url,oiDocs)
    assert.match(ref.details.join(' '),/不能用外站当前数据还原/)
    assert.doesNotMatch(ref.details.join(' '),/最新源端时刻/)
    const body=await (await exportedByShippedBundle(r)).text()
    for (const token of [oiDocs,formerOkx,cmDocs,fedOfficial,fedMirror,expected[i],row.body,'签发原链接','阅读版'])
      assert(body.includes(token),token)
    assert.equal(JSON.stringify(r),before)
  }
})

test('Q07/Q30: a mismatched publication retains the original pin; matching the same bytes still cannot admit legacy source proof',async()=>{
  const snapshot=process.env.TIDAL_NAV_STORE ? publicationAt(process.env.TIDAL_NAV_STORE):storedPublication()
  const originalBytes=Buffer.from(snapshot.raw.report)
  const prior=JSON.parse(originalBytes)
  const original=prior.reports[0],oldPin=issueRecord(original)
  const altered=structuredClone(prior)
  const rawAltered=altered.reports[0],{row,link}=legacyOI(rawAltered)
  const unmodifiedText=row.body
  link.proof={kind:'oi',asOf:rawAltered.asOf,retrievedAt:rawAltered.asOf,cached:false,
    points:[['2026-12-11',111],['2026-12-12',987654321.25]]}
  const changedPin=issueRecord(rawAltered)
  assert.notEqual(changedPin.hash,oldPin.hash)
  const good=storeFixture(snapshot),other=storeFixture(snapshot)
  other.set('report',altered)
  const hash=body=>createHash('sha256').update(body).digest('hex')
  const originalHash=hash(originalBytes),fakeHash=hash(other.body('report'))
  assert.notEqual(fakeHash,originalHash)
  const time=Date.parse(snapshot.meta.built)
  const calls=[]
  let marker=good,report=good
  const wire=createReader({clock:()=>time,storage:()=>null,request:async key=>{
    assert(['version','report'].includes(key))
    const fixture=key==='version'?marker:report,body=fixture.body(key)
    calls.push([key,key==='version'?JSON.parse(body).reportHash:hash(body)])
    return new Response(body,{headers:{Date:fixture.date(),'Content-Type':'application/json'}})
  }})
  const state=createReportViewState(()=>assert.fail('must retain a previously verified snapshot, not the embedded fallback'))
  const useCurrent=()=>readPublishedReport({read:wire,url:'report',versionUrl:'version',active:()=>true,
    previousRelease:state.archive?.release,publicationClock:state.publicationClock})
  const select=pin=>selectArchive(state.view().reports,original.day,new URLSearchParams(pin))
  const exported=async pin=>(await exportedByShippedBundle(select(pin).report)).text()
  const accept=result=>{
    assert(result.publication.paired,'separate canonical marker and report Date are present')
    state.accept({...result.archive,release:result.release},'',result.publication)
  }
  accept(await useCurrent())
  assert.deepEqual(calls.splice(0),[['version',originalHash],['report',originalHash]])
  const oldExport=await exported(oldPin)
  assert(oldExport.includes(oldPin.hash))
  assert(oldExport.includes(unmodifiedText))

  report=other
  await assert.rejects(useCurrent(),error=>error.inconsistent && /checksum mismatch/.test(error.message))
  assert.deepEqual(calls.splice(0),[['version',originalHash],['report',fakeHash]])
  state.reject('校验失败，保留旧稿。')
  assert.deepEqual(issueRecord(select(oldPin).report),oldPin)
  assert.deepEqual(select(changedPin),{})
  assert.equal(await exported(oldPin),oldExport)

  marker=other
  accept(await useCurrent())
  assert.deepEqual(calls.splice(0),[['version',fakeHash],['report',fakeHash]])
  assert.deepEqual(select(oldPin),{})
  const accepted=select(changedPin).report
  assert.deepEqual(issueRecord(accepted),changedPin)
  assert.deepEqual(legacyOI(accepted).link.proof,link.proof,'retain the raw record without accepting its proof')
  const ref=legacyReportReference(legacyOI(accepted).link,3,legacyOI(accepted).row,accepted)
  assert.match(ref.details.join(' '),/来源凭据未通过核验/)
  assert.doesNotMatch(ref.details.join(' '),/987654321\.25|本期固化证据|最新源端时刻/)
  const reading=await exported(changedPin)
  for (const text of ['来源凭据未通过核验',unmodifiedText,changedPin.hash]) assert(reading.includes(text),text)
  assert.doesNotMatch(reading,/987654321\.25|本期固化证据|最新源端时刻/)
  assert.deepEqual(snapshot.raw.report,originalBytes)
})

test('source batch panel uses the real outer retained input and explicitly differentiates it from observations or spot quotes',()=>{
  const HTML=shell.replace(/(\/\* TIDAL_(UI|CSS)_START \*\/)[\s\S]*?(\/\* TIDAL_\2_END \*\/)/g,'$1$3')
  assert.equal(HTML.split('marketBatch:u.asOf,now,batchState:loading?"pending":m?"local":"synced"').length,2)
  assert.equal(HTML.split('views.SourcesPage,{m:e,go:t,feed:a,calendar:r,marketBatch,batchState,now,links:Cj,views,hosted:Di}').length,2)
  assert.equal(HTML.split('"aria-describedby":"market-source-batch-help"').length,2)
  const tags=(node,props,...children)=>({node,props:props || {},children})
  const v=vm.runInNewContext(packaged+';TidalUI',{URL,URLSearchParams,location:new URL('file:///tidal-macro/index.html'),window:{},navigator:{onLine:false}})
  const views=v.createViews({React:{createElement:tags,useRef:()=>({current:null})},indicators:atlas,links:{},events:v.events,replay:{},pages:{}})
  const read=x=>Array.isArray(x)?x.map(read).join(''):x && typeof x==='object'?read(x.children):x || ''
  for (const [state,detail] of [['pending','仍展示当前快照'],['local','未确认本轮联网更新'],['synced','当前已读取']]) {
    const input={time:'2026-12-13T01:32:20.002+08:00',state}
    const directory=views.SourcesPage({m:{},feed:{},calendar:{},links:{},marketBatch:input.time,batchState:state,
      views:{...views,useValue:(_,initial)=>[initial]}})
    const batch=directory.children.flatMap(section=>section.children).filter(child=>child?.node===views.MarketBatch)
    assert.equal(batch.length,1)
    const panel=views.MarketBatch(batch[0].props)
    assert.equal(panel.props['data-state'],state)
    assert(read(panel).includes(detail))
    assert.match(read(panel),/2026-12-12T17:32:20\.002Z UTC/)
    assert.match(read(panel),/不是单个指标的观测日或现货报价时间/)
  }
  for (const time of [undefined,'2026-11-31T01:00:00Z','2026-12-12T09:15:00']) {
    const panel=views.MarketBatch({time,state:'local'})
    assert.match(read(panel),/未收录有效时刻/)
    assert.doesNotMatch(read(panel),/1970|undefined/)
  }
})

function shippedSourceViews() {
  const React={Fragment:'Fragment',createElement:(node,props,...children)=>({node,props:props || {},children})}
  const ui=vm.runInNewContext(packaged+';TidalUI',{URL,URLSearchParams,
    location:new URL('file:///tidal-macro/index.html'),window:{},navigator:{onLine:false}})
  return ui.createViews({React,indicators:atlas,links:{},events:ui.events,replay:{},pages:{}})
}
function renderSource(el) {
  if (Array.isArray(el)) return el.flatMap(renderSource)
  if (!el || typeof el!=='object') return []
  if (typeof el.node==='function') return renderSource(el.node({...el.props,children:el.children}))
  return [el,...renderSource(el.children)]
}
function sourceText(el) {
  if (Array.isArray(el)) return el.map(sourceText).join('')
  if (!el || typeof el==='boolean') return el===0?'0':''
  if (typeof el!=='object') return String(el)
  if (typeof el.node==='function') return sourceText(el.node({...el.props,children:el.children}))
  return sourceText(el.children)
}
const currentFixture=()=>process.env.TIDAL_NAV_STORE ?
  JSON.parse(readFileSync(process.env.TIDAL_NAV_STORE+'/market.json')) : raw

test('Q04 shipped netflow separates its calculation time from both admitted leg clocks and names each cached leg',()=>{
  const fixture=currentFixture(), original=JSON.stringify(fixture)
  const real=readMarketSeries(fixture)
  const [d,v]=fixture.series.netflow.points.at(-1)
  assert.equal(Object.keys(fixture.series).length,process.env.TIDAL_NAV_STORE?68:65)
  assert(netflowInputs(real,[d,v]),'start from both genuine admitted inputs')
  const views=shippedSourceViews()
  for(const cached of ['inflow','outflow','both']) {
    const m=structuredClone(real), calcAt=m.netflow.retrievedAt
    assert.equal(m.netflow.cached,undefined,'the collector marks the reused inputs, not this derived record')
    for(const [key,ms] of [['inflow',1375],['outflow',2375]]) {
      m[key].cached=cached===key || cached==='both'
      m[key].retrievedAt=new Date(sourceStamp(m[key].retrievedAt)-ms).toISOString()
    }
    const before=JSON.stringify(m), basis=netflowInputs(m,[d,v])
    assert(basis?.cached)
    const card=views.MarketSource({m,id:'netflow'}), nodes=renderSource(card), all=sourceText(card)
    assert.match(all,/使用缓存输入计算/)
    assert(all.includes('UTC 观测日 '+d+' · 快照原值 '+v+' BTC'))
    assert(all.includes(netflowReconciliation(v,basis.inflow,basis.outflow)))
    const calc=nodes.find(elem=>elem.props['data-flow-clock']==='netflow')
    assert.equal(calc?.props.dateTime,sourceIsoUTC(calcAt))
    for(const [key,name,time] of [['inflow','流入',basis.inflowAt],['outflow','流出',basis.outflowAt]]) {
      const leg=nodes.find(elem=>elem.props['data-flow-leg']===key)
      assert.match(sourceText(leg),new RegExp(name+'采集标记'))
      assert.equal(renderSource(leg).find(elem=>elem.node==='time')?.props.dateTime,sourceIsoUTC(time))
      assert.equal(sourceText(leg).includes('沿用缓存'),cached===key || cached==='both',key)
    }
    const legs=nodes.filter(elem=>elem.node==='time' && elem.props['data-flow-clock']!=='netflow')
    assert(legs.some(t=>t.props.dateTime===basis.inflowAt) && legs.some(t=>t.props.dateTime===basis.outflowAt))
    assert.notEqual(basis.inflowAt,basis.outflowAt)
    assert.equal(JSON.stringify(m),before)
  }
  assert.equal(JSON.stringify(fixture),original)
})

test('Q04 shipped netflow preserves the stated raw value, uses exact three-satoshi limit and never fabricates missing rows or clocks',()=>{
  const m=readMarketSeries(currentFixture())
  const [d,v]=m.netflow.points.at(-1)
  const views=shippedSourceViews()
  const calc=sample=>views.MarketSource({m:sample,id:'netflow'})
  for(const breakBasis of [
    x=>delete x.inflow,
    x=>{x.outflow.points=x.outflow.points.filter(([day])=>day!==d)},
    x=>{x.outflow.points=[...x.outflow.points,[d,7]]},
    x=>{x.inflow.retrievedAt='2026-12-13T00:00:00'}, // no zone
    x=>{x.inflow.retrievedAt=new Date(sourceStamp(x.netflow.retrievedAt)+1).toISOString()},
    x=>{x.inflow.points=x.inflow.points.map(row=>row[0]===d?[d,NaN]:row)}
  ]) {
    const sample=structuredClone(m)
    breakBasis(sample)
    assert.equal(netflowInputs(sample,[d,v]),null)
    const card=calc(sample), text=sourceText(card)
    assert(text.includes('快照原值 '+v+' BTC'))
    assert.match(text,/未通过核验，未重算/)
    assert.doesNotMatch(text,/按已公布小数重算|同日原值：|NaN|使用缓存输入计算/)
    assert.equal(renderSource(card).filter(x=>x.props['data-flow-leg']).length,0)
    assert.equal(renderSource(card).find(x=>x.props['data-flow-clock']==='netflow')?.props.dateTime,sourceIsoUTC(m.netflow.retrievedAt))
  }
  const noCalcClock=structuredClone(m)
  noCalcClock.netflow.retrievedAt='2026-11-31T17:00:00Z'
  const noClock=calc(noCalcClock), unavailable=sourceText(noClock)
  assert.match(unavailable,/净额计算标记：有效时刻未收录/)
  assert.doesNotMatch(unavailable,/1970|按已公布小数重算/)
  assert.equal(renderSource(noClock).filter(x=>x.props['data-flow-leg'] || x.props['data-flow-clock']).length,0)
  for(const [inflow,delta] of [[10.00000003,'+0.00000003'],[9.99999997,'-0.00000003'],
    [10.000000031,null],[9.999999969,null]]) {
    const sample=structuredClone(m), retained=[d,7]
    sample.inflow.points=[[d,inflow]]
    sample.outflow.points=[[d,3]]
    sample.netflow.points=[retained]
    const card=calc(sample), text=sourceText(card)
    assert(text.includes('快照原值 7 BTC'))
    assert.equal(netflowInputs(sample,retained)!==null,delta!==null)
    if (delta) {
      assert(text.includes('FlowInExNtv '+inflow+' BTC'))
      assert(text.includes('重算减原存 '+delta+' BTC'))
    } else {
      assert.match(text,/未重算/)
      assert.doesNotMatch(text,/按已公布小数重算/)
      assert.equal(renderSource(card).filter(x=>x.props['data-flow-leg']).length,0)
    }
  }
})

test('Q05 shipped FedWatch distinguishes New York current meeting date from past without changing the saved windows',()=>{
  const snapshot=currentFixture(), before=JSON.stringify(snapshot)
  const views=shippedSourceViews()
  const old=views.snapshotWatch(snapshot,Date.parse('2027-01-28T01:00:00Z'))
  assert.equal(old.meeting,'2027-01-27')
  assert.equal(old.meetings[0].meeting,old.meeting)
  for(const [iso,scope,label] of [
    ['2027-01-27T04:59:59.999Z','later','快照中的后续会期'],
    ['2027-01-27T05:00:00.000Z','today','美国东部今日会期'],
    ['2027-01-28T01:00:00.000Z','today','美国东部今日会期'],
    ['2027-01-28T05:00:00.000Z','historical','已过会期 · 历史预期'],
    ['2027-12-28T05:00:00.000Z','historical','已过会期 · 历史预期']
  ]) {
    const watch=views.snapshotWatch(snapshot,Date.parse(iso))
    assert.equal(watch.meeting,old.meeting,iso)
    assert.equal(watch.date,old.date,iso)
    assert.equal(JSON.stringify(watch.meetings),JSON.stringify(old.meetings),iso)
    const selected=watch.meetings.find(row=>row.meeting===old.meeting)
    const card=views.WatchEvidence({watch,selected}), nodes=renderSource(card), text=sourceText(card)
    assert.equal(nodes.find(x=>x.props['data-watch-horizon'])?.props['data-watch-horizon'],scope,iso)
    assert(text.includes(label),iso)
    for(const token of [watch.date,selected.meeting,selected.cut+'%',selected.hold+'%',selected.hike+'%','采集标记'])
      assert(text.includes(token),token)
    assert.doesNotMatch(text,/下一次|实时预期|已官宣结果/)
    assert(nodes.some(x=>x.props.href===fedOfficial) && nodes.some(x=>x.props.href===fedMirror))
    if(scope==='historical' && iso.includes('01-28')) {
      const later=views.WatchEvidence({watch,selected:watch.meetings[1]})
      assert.equal(renderSource(later).find(x=>x.props['data-watch-horizon'])?.props['data-watch-horizon'],'later')
    }
  }
  const unavailable=views.WatchEvidence({watch:{...old,viewNyDay:null},selected:old.meetings[0]})
  assert.match(sourceText(unavailable),/当前会期时点未能核对/)
  assert.doesNotMatch(sourceText(unavailable),/下一次|实时预期/)
  assert.equal(renderSource(unavailable).find(x=>x.props['data-watch-horizon'])?.props['data-watch-horizon'],'unknown')
  assert.equal(JSON.stringify(snapshot),before)
  assert(shell.includes('children:"FedWatch 市场定价"}),(0,O.jsx)(ry,{full:!0,watch:e})'))
  assert(!shell.includes(String.raw`\u4E0B\u4E00\u6B21\u5229\u7387\u8DEF\u5F84`))
})
