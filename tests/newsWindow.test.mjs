import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import {storySelection} from '../ui/eventContext.js'
import {newsWindow} from '../ui/newsWindow.js'

const {series}=JSON.parse(readFileSync(new URL('../public/store/market.json',import.meta.url)))
const snapshotAt='2026-12-26T11:21:52Z'
const now=Date.parse(snapshotAt)
const iso='2026-12-16T23:00Z'
const d=n=>'2026-12-'+n
const rows=(...days)=>days.map(n=>[d(n),100+n])
function quote(id,points,patch={}) {
  const {name,frequency,unit,url,source}=series[id]
  return {name,frequency,unit,url,source,snapshotAt,retrievedAt:snapshotAt,
    asOf:id==='us2y' ? d(24) : d(24)+'T19:00Z',points,...patch}
}
const btc=(points,patch)=>newsWindow('btc',quote('btc',points,patch),iso,now)

test('December 16 UTC, both intervals recomputed from seven published series without using the story day',()=>{
  // Dec 14, 15 and 17 observations from the Dec 26 public snapshot.
  const samples={
    btc:[45696.640625,44234.39453125,44772.53515625],
    eth:[1383.43676758,1379.58508301,1435.2388916],
    nasdaq:[23308.75,23106.4296875,24420.1796875],
    gold:[3689.60009766,3738.10009766,3734.60009766],
    usd:[105.91999817,105.72000122,106.05000305],
    us2y:[4.72,4.67,4.81],
    mstr:[59.04999924,56.75999832,58.79999924]
  }
  for (const [id,[b,p,a]] of Object.entries(samples)) {
    const points=[[d(14),b],[d(15),p],[d(17),a],...rows(24)]
    const check=()=>newsWindow(id,quote(id,points),iso,now)
    const result=check()
    assert.equal(result.date,d(16))
    assert.equal(result.notice,'')
    for (const [span,from,to,start,end,bp] of [[result.before,14,15,b,p,-5],[result.across,15,17,p,a,14]]) {
      assert.deepEqual({...span,change:0},{from:d(from),to:d(to),start,end,change:0,unit:id==='us2y'?'bp':'%'})
      assert.ok(Math.abs(span.change-(id==='us2y'?bp:100*(end/start-1)))<1e-10)
    }
    points.splice(2,0,[d(16),999])
    assert.deepEqual(check(),result)
    assert.deepEqual(newsWindow(id,quote(id,points),'2026-12-17T07:00+08:00',now),result)
  }
})

test('cash weekends and known holidays differ from daily crypto and uncertain weekday markets',()=>{
  const points=rows(17,18,19,20,21,24)
  for (const id of ['btc','eth','nasdaq','mstr','gold','usd','us2y']) {
    const {across}=newsWindow(id,quote(id,points),'2026-12-19T04:30Z',now)
    assert.equal(across.from,d(18))
    assert.equal(across.to,['btc','eth'].includes(id)?d(20):d(21))
  }
  const thanks=['23','24','25','27'].map(n=>['2026-11-'+n,100])
  const check=id=>newsWindow(id,quote(id,[...thanks,...rows(24)]),'2026-11-25T14:00Z',now)
  assert.equal(check('nasdaq').across.to,'2026-11-27')
  for (const id of ['gold','usd','us2y']) assert.equal(check(id).across,null)
})

test('missing, duplicate, nonpositive or nonfinite endpoints never move the window',()=>{
  for (const middle of [[],rows(17,17),[[d(17),NaN]],[[d(17),0]],[[d(17),-1]],[['2026-12-32',3]]]) {
    const result=btc([...rows(14,15),...middle,...rows(18,24)])
    assert.ok(result.before)
    assert.equal(result.across,null)
  }
  assert.equal(btc(rows(13,15,17,24)).before,null)
  assert.ok(btc(rows(13,15,17,24)).across)
  for (const points of [rows(14,16,17,24),rows(14,17,15,24),rows(24),[],null]) {
    const result=btc(points)
    assert.equal(result.before,null)
    assert.equal(result.across,null)
  }
  const overflow=btc([[d(14),Number.MIN_VALUE],...rows(15,17,24)])
  assert.equal(overflow.before,null)
})

test('source day never matures with elapsed time for dynamic quotes, even with a later appended row',()=>{
  for (const id of ['btc','eth','gold','usd']) {
    const s=quote(id,rows(14,15,17,18),{asOf:d(17)+'T18:00Z'})
    const result=newsWindow(id,s,iso,now)
    assert.ok(result.before)
    assert.equal(result.across,null)
  }
})

test('cash market early close requires a verified timestamp and a completed UTC day',()=>{
  for (const id of ['nasdaq','mstr']) {
    const check=(asOf,at=snapshotAt)=>newsWindow(id,quote(id,rows(21,22,23,24),
      {asOf,retrievedAt:at,snapshotAt:at}),d(23)+'T01:00Z',Date.parse(at))
    assert.equal(check(d(24)+'T17:59Z').across,null)
    assert.ok(check(d(24)+'T18:00Z').across)
    assert.equal(check(d(24)+'T18:00Z',d(24)+'T19:00Z').across,null)
  }
})

test('reject invalid or future story timestamps and source metadata, disclose cache and age',()=>{
  const points=rows(14,15,17,24)
  const s=quote('btc',points)
  for (const stamp of ['2026-02-30T00:00Z',d(16),d(16)+'T00:00',d(16)+'T24:00Z',d(26)+'T13:00Z',null])
    assert.equal(newsWindow('btc',s,stamp,now).date,null)
  assert.equal(newsWindow('btc',s,iso,NaN).date,null)
  for (const patch of [{source:'bad'},{snapshotAt:'2026-12-27T00:00Z'},{asOf:'2026-02-30'}, {cached:true},{failedYears:['2026']}]) {
    const result=btc(points,patch)
    assert.equal(result.before,null)
    assert.equal(result.across,null)
    if (patch.cached || patch.failedYears) assert.match(result.notice,/缓存/)
  }
  const old=newsWindow('btc',s,iso,Date.parse('2027-01-01T00:00Z'))
  assert.ok(old.across)
  assert.match(old.notice,/过期/)
})

test('a future source cannot authorize history and an annual cache blocks only its own endpoints',()=>{
  for (const asOf of ['2026-12-26T11:21:53Z','2026-12-27']) {
    const result=btc(rows(14,15,17,24),{asOf})
    assert.equal(result.before,null)
    assert.equal(result.across,null)
  }
  const points=[['2025-12-30',4],['2025-12-31',4.1],['2026-01-02',4.2],...rows(24)]
  const s=quote('us2y',points,{failedYears:['2026']})
  const result=newsWindow('us2y',s,'2026-01-01T17:00Z',now)
  assert.ok(result.before)
  assert.equal(result.across,null)
  assert.match(result.notice,/缓存/)
})

test('INT-139-05: a plain RSS story receives the market, visit selection and clock from the shipped shell',()=>{
  const shell=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const start=shell.indexOf('function SR('),end=shell.indexOf('var v9=',start)
  assert.ok(start>=0 && end>start)
  const story={url:'https://example.org/rss/1',topic:'other',iso}
  const other={...story,url:'https://example.org/rss/2'}
  const saved={...storySelection(story),asset:'gold'}
  const context=storySelection(story,saved)
  assert.equal(context.asset,'gold')
  assert.equal(storySelection(other,saved).asset,'btc')
  const m=Object.freeze({gold:quote('gold',rows(14,15,17,24))})
  const views={Headline:'Headline',storyRelease:()=>null,useStoryCase:item=>{
    assert.equal(item,story)
    return context
  }}
  const render=vm.runInNewContext(shell.slice(start,end)+';SR',{
    views,e2:{jsx:(tag,props)=>({tag,props})},xR:{other:'其他'}
  })
  const go=()=>{}
  const {tag,props}=render({go,stories:[other,story],m,focus:story.url,now})
  assert.equal(tag,views.Headline)
  for (const [key,value] of Object.entries({story,go,label:'其他',m,context,now}))
    assert.equal(props[key],value,key)
})

test('INT-139-06: a Treasury endpoint needs a dated disclosure collected at or after 17:00 New York',()=>{
  for (const [month,utcHour] of [['12',22],['06',21]]) {
    // The 11th is a weekday in both months. Retain the same before pair.
    const prefix='2026-'+month+'-'
    const points=[8,9,11].map(n=>[prefix+String(n).padStart(2,'0'),4+n/100])
    const date=prefix+'11'
    const check=(retrievedAt,asOf=date)=>{
      const s=quote('us2y',points,{asOf,retrievedAt})
      const result=newsWindow('us2y',s,prefix+'10T14:00Z',now)
      assert.ok(result.before)
      return result.across
    }
    assert.equal(check(date+'T'+(utcHour-1)+':59:59.999Z'),null)
    const at=date+'T'+utcHour+':00:00Z'
    assert.equal(check(at).to,date)
    assert.equal(check(prefix+'12T03:00:00Z').to,date)
    assert.equal(check(at,at),null)
  }
})
