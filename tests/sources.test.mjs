import assert from 'node:assert/strict'
import test from 'node:test'
import raw from '../public/store/market.json' with {type:'json'}
import seed from '../public/store/report.json' with {type:'json'}
import originals from '../content/recovered-reports.json' with {type:'json'}
import {
  cmDocs,fedMirror,fedOfficial,formerOkx,oiDocs,sourceCategory,sourceHost,safeSource,marketSource,
  validSourceProof,frozenSource,reportReference,sourceStamp,fedDistribution,netflowInputs,netflowReconciliation
} from '../lib/sourceRecords.js'
import {validReport} from '../lib/reportArchive.js'
import {reportMarkdown} from '../ui/reportMarkdown.js'
import {issueRecord} from '../ui/evidence.js'
import {pct,signed} from '../lib/research.ts'
import {site} from './site.mjs'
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

test('new issue generation freezes the datapoints it actually used and exports those, never latest data',()=>{
  const working=site()
  try {
    const r=working.read('report').reports[0]
    assert(validReport(r))
    const keyed={}
    for(const link of r.sections.flatMap(s=>s.rows).flatMap(row=>row.links))
      if (link.proof) keyed[link.proof.kind]=link
    assert.deepEqual(Object.keys(keyed).sort(),['fedwatch','netflow','oi'])
    const oi=keyed.oi.proof
    assert.deepEqual(oi.points,raw.series.oi.points.slice(-2))
    assert.equal(oi.asOf,raw.series.oi.asOf)
    const row=r.sections[3].rows.find(x=>x.links.some(l=>l.proof?.kind==='oi'))
    assert(row.body.includes(signed(pct(oi.points[0][1],oi.points[1][1]))))
    const out=reportMarkdown(r,{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0},
      'https://disketr.github.io/tidal-macro/').text
    for (const token of [
      issueRecord(r).hash,oiDocs,String(oi.points[0][1]),String(oi.points[1][1]),fedOfficial,fedMirror,
      'FlowInExNtv','FlowOutExNtv',String(keyed.netflow.proof.net),keyed.fedwatch.proof.meeting,
      String(keyed.fedwatch.proof.hike),r.asOf,
    ]) assert(out.includes(token),token)
    assert(!out.includes(formerOkx))
    assert.equal(new TextDecoder('utf-8',{fatal:true}).decode(new TextEncoder().encode(out)),out)
  } finally {working.cleanup()}
})

test('Dec 16 old originals retain exact pins, source links and the observed text; no retroactive raw inputs',()=>{
  const hashes=['23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9',
    'cbcb02de1aeaa7e9e067c38f7d6621b44532bad1dcf3c41f02e54dcad23db218']
  for(const [i,r] of originals.entries()) {
    const before=JSON.stringify(r)
    const row=r.sections[3].rows.find(x=>x.links.some(l=>l.url===formerOkx))
    const old=row.links.find(l=>l.url===formerOkx)
    const checked=reportReference(old,3,row,r)
    assert.equal(checked.main.url,oiDocs)
    assert.match(checked.details.join(' '),/不能用外站当前数据还原/)
    assert(!checked.details.some(line=>line.includes('最新源端时刻')))
    const out=reportMarkdown(r,{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0},
      'https://disketr.github.io/tidal-macro/').text
    for (const token of [oiDocs,formerOkx,cmDocs,fedOfficial,fedMirror,hashes[i],row.body,'签发原链接'])
      assert(out.includes(token),token)
    assert.equal(issueRecord(r).hash,hashes[i])
    assert.equal(JSON.stringify(r),before)
  }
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
  for(const bad of ['javascript:alert(1)','https://u:p@source.example/','https://wrong\\path/','']) {
    assert.equal(safeSource(bad),'')
    assert.equal(sourceHost(bad),'')
    assert.equal(sourceCategory(bad),'来源地址缺失')
  }
})
