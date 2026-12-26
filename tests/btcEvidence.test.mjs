import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {diagnose} from '../lib/research.ts'
import {btcEvidenceIssue,day} from '../ui/freshness.js'
import {readMarketSeries} from '../ui/market.js'
import {readableReportShape} from '../lib/reportShape.js'

const date='2026-12-18', clock=date+'T22:30:00Z', now=Date.parse(clock)+1000
function row(name,period=date,frequency='日度',values=[100,101],asOf=period) {
  const prev=new Date(Date.parse(period)-day).toISOString().slice(0,10)
  return {name,frequency,asOf,retrievedAt:clock,source:'test',unit:'USD',delay:'test',
    url:'https://example.invalid/',points:[[prev,values[0]],[period,values[1]]]}
}
function snapshot(etfDay='2026-12-11'){
  const rolling=(name,n)=>row(name,date,'滚动 24h',[50,n],clock)
  return {asOf:clock,series:{
    btc:row('BTC',date,'日线',[100,105],clock),eth:row('ETH',date,'日线',[10,10],clock),
    etf:row('ETF',etfDay,'美股交易日',[0,200]),stable:row('stable'),
    netflow:row('netflow','2026-12-17'),oi:row('oi',date,'日度',[100,99],date+'T16:00:00Z'),
    liquidations:rolling('total',100),shortliq:rolling('short',75),longliq:rolling('long',25),
  }}
}
function screen(input,at=now){
  const r=diagnose(readMarketSeries(input),at,btcEvidenceIssue)
  return {...r,...Object.fromEntries(r.evidence.map(e=>[e.id,e]))}
}
test('all displayed dates govern the badge, but only qualifying inputs affect the score',()=>{
  const s=snapshot(),r=screen(s)
  assert.equal(r.stable.aligned,false)
  assert.deepEqual(r.stable.used,['stable'])
  assert.equal(r.stable.weight,1)
  for(const id of r.stable.items)s.series[id]=row(id)
  assert.equal(screen(s).stable.aligned,true)
  s.series.netflow.points[1][0]='2026-12-17'
  assert.equal(screen(s).stable.aligned,false)
  assert.equal(diagnose(s.series).evidence.find(e=>e.id==='stable').aligned,false)
  s.series.stable.points[0][0]='2026-12-16'
  assert.deepEqual(screen(s).stable.used,[])
})
test('one comparable signal cannot establish divergence between signals',()=>{
  const s=snapshot()
  s.series.fear=row('fear')
  delete s.series.oi
  delete s.series.stable
  const r=screen(s)
  assert.deepEqual(r.evidence.flatMap(e=>e.used),['fear'])
  assert.equal(r.best,null)
  assert.equal(r.summary,'证据未形成明确方向，主因待确认')
})
test('a prior disclosure, a delayed flow, a cache and an unconfirmed close cannot take the lead',()=>{
  const s=snapshot(date)
  assert.equal(screen(s).etf.weight,2)
  assert.match(screen(snapshot('2026-12-17')).etf.status,/跨日披露/)
  assert.match(screen(snapshot()).etf.status,/披露滞后.*不作为当期判断/)
  s.errors={etfnew:true}
  assert.equal(screen(s).etf.weight,0)
  delete s.errors
  s.series.etf.retrievedAt=date+'T21:59:59Z'
  assert.equal(screen(s).etf.weight,0)
  s.series.etf.retrievedAt=clock
  assert.equal(screen(s,now+46*60000).etf.weight,0)
  assert.equal(screen(s,now-2000).best,null)
})
test('the liquidation window and the OKX observation must be usable independently',()=>{
  const s=snapshot()
  assert.equal(screen(s).best.id,'oi')
  s.series.shortliq.asOf=date+'T22:29:59Z'
  assert.equal(screen(s).oi.weight,0)
  s.series.shortliq.asOf=clock
  s.series.oi=row('oi','2026-12-17','日度',[100,90],'2026-12-17T23:00:00Z')
  assert.deepEqual(screen(s).oi.used,[])
  s.series.oi=snapshot().series.oi
  s.errors={liq3:true}
  assert.deepEqual(screen(s).oi.used,[])
})
test('Friday to Monday and Christmas closures permit consecutive macro observations, not skipped sessions or BTC days',()=>{
  for(const [prev,next] of [['2026-12-18','2026-12-21'],['2026-12-24','2026-12-28']]){
    const t=next+'T22:30:00Z'
    const m={}
    for(const id of ['btc','real','usd','nasdaq']){
      m[id]={...row(id,next,'日线',[100,101],id==='real'?next:t),retrievedAt:t,snapshotAt:t}
      if(id!=='btc')m[id].points[0][0]=prev
    }
    const fed=()=>diagnose(m,Date.parse(t),btcEvidenceIssue).evidence[0]
    assert.equal(fed().used.length,3)
    m.btc.points[0][0]=prev
    assert.equal(fed().used.length,0)
    m.btc.points[0][0]=new Date(Date.parse(next)-day).toISOString().slice(0,10)
    m.nasdaq.points[0][0]='2026-12-17'
    assert.equal(fed().used.length,0)
  }
})
test('new reports distinguish lagging ETF observations from eligible evidence and omit them from the model',t=>{
  const root=fileURLToPath(new URL('../',import.meta.url)),dir=mkdtempSync(join(tmpdir(),'tidal-btc-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const store=join(dir,'public/store')
  mkdirSync(store,{recursive:true})
  mkdirSync(join(dir,'scripts'))
  for (const k of ['lib','ui','content']) symlinkSync(join(root,k),join(dir,k),'dir')
  for (const k of ['scripts/report.mjs','scripts/reportWriteGuard.mjs','package.json']) copyFileSync(join(root,k),join(dir,k))
  writeFileSync(join(store,'calendar.json'),JSON.stringify({items:[]}))
  writeFileSync(join(store,'news.json'),JSON.stringify({checked:clock,items:[]}))
  const hook=`
    Date.now=()=>${now}
    globalThis.fetch=async(_,opts)=>{
      const markets=JSON.parse(JSON.parse(opts.body).messages[1].content).markets
      console.log(JSON.stringify(Object.keys(markets)))
      throw Error('offline test')
    }
    process.argv.push('--dry-run')
    await import('./scripts/report.mjs')`
  function preview(d){
    const input=snapshot(d)
    delete input.series.oi
    delete input.series.stable
    input.series.fear=row('fear')
    writeFileSync(join(store,'market.json'),JSON.stringify(input))
    const out=execFileSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',hook],
      {cwd:dir,encoding:'utf8',env:{REPORT_API_KEY:'offline',REPORT_BASE_URL:'https://example.invalid',REPORT_MODEL:'offline'}})
    const [keys,report]=out.trim().split('\n').map(x=>JSON.parse(x))
    assert(!existsSync(join(store,'report.json')))
    assert(readableReportShape(report))
    return {keys,report,study:report.sections[6].rows[0].title}
  }
  const stale=preview('2026-12-11'),eligible=preview(date)
  assert(!stale.keys.includes('etf'))
  assert(eligible.keys.includes('etf'))
  assert.match(stale.report.sections[2].rows.at(-1).body,/披露滞后.*不作为当期判断.*2026-12-11/)
  assert.match(stale.report.sections[3].rows[1].title,/背景参考/)
  assert.doesNotMatch(stale.study,/ETF/)
  assert.equal(stale.report.theme,'证据未形成明确方向，主因待确认')
  assert.match(eligible.study,/ETF/)
  assert.match(eligible.report.theme,/机构资金/)
})

test('the two single-input groups cannot yield a candidate, even with maximal alignment',()=>{
  const s=snapshot()
  s.series.fear=row('fear')
  s.series.oi=row('oi','2026-12-17')
  const r=screen(s)
  assert.equal(r.threshold,2)
  assert.deepEqual(r.evidence.map(g=>[g.maximum,g.ceiling,g.weight]),[
    [3,0,0],[2,0,0],[1,1,1],[3,0,0],[1,1,1]
  ])
  assert.equal(r.best,null)
  assert.deepEqual(r.oi.inputs.filter(i=>i.issue),[{id:'oi',issue:'与 BTC 跨日'}])
  assert.equal(r.fed.inputs.filter(i=>i.issue==='观测缺失').length,3)
  assert.equal(r.etf.inputs[0].issue,'披露滞后 · 待核实')
  const invalid=screen(s,now+46*60000)
  assert(invalid.btcIssue)
  assert(invalid.evidence.every(g=>g.ceiling===0&&g.used.length===0))
})

test('a tied lead at two still requires independent evidence',()=>{
  const s=snapshot(date)
  const rates=row('real',date,'交易日',[2,1])
  Object.assign(s.series,{real:rates,usd:row('usd',date,'日线',[100,99],clock),
    nasdaq:row('nasdaq',date,'日线',[100,99],clock)})
  delete s.series.oi
  const r=screen(s)
  assert.equal(r.fed.weight,2)
  assert.equal(r.etf.weight,2)
  assert.equal(r.best,null)
})
