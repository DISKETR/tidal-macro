// Run from the repository root with node --experimental-strip-types.
// No network. The optional expanded market file is the reviewed Dec 22
// snapshot. The price chart always uses synthetic Dec 2026 winter sessions.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {sample} from './observationFixtures.mjs'
import {sampleArchive,site} from './fullHistoryFixture.mjs'
import {storeFixture} from './storeFixture.mjs'
import {dailyRequest} from './dailyRequest.mjs'
import {STOCK_CODES} from '../ui/stockDirectory.js'
import {stocks} from '../ui/market.js'
import {pairs,tickerUrl} from '../ui/spot.js'

const html=readFileSync('public/index.html')
const seed=JSON.parse(readFileSync('content/stock-iex-start.json'))
const us=STOCK_CODES.filter(s=>s!=='000660.KS')
const common=['us2y','real','us10y','usd','gold','btc']
const currencies=common.slice(3)
const markets=process.env.TIDAL_SECTOR_MARKET
const observation=markets?JSON.parse(readFileSync(markets)):synthetic()
const now=Date.parse(observation.asOf)+60000
const start='2026-11-23',end='2026-12-21'
const tradeDays=[15,16,17,18,21,22]
const previous=tradeDays.slice(1).map((day,i)=>session(day,tradeDays[i]))
const current=previous.pop()
const {generatedAt,tradeDate,previousDate,nightStart,preStart,through,previousClose}=current
const bars=current.sessions.overnight
const night={version:1,source:'alpaca',feed:'boats',timeframe:'1Min',rows:Object.fromEntries(us.map(symbol=>[
  symbol,{symbol,generatedAt,tradeDate,previousDate,nightStart,preStart,through,previousClose,previousPost:null,
    overnight:symbol==='MU'?{time:bars.at(-1).time,price:bars.at(-1).close,open:bars[0].open,
      high:bars.at(-1).high,low:bars[0].low,volume:bars.reduce((n,b)=>n+b.volume,0)}:null}]))}
const archives=sampleArchive('MU')
const source='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const shot=async(page,name)=>{if(process.env.TIDAL_SECTOR_SHOTS)await page.screenshot({path:process.env.TIDAL_SECTOR_SHOTS+'/'+name+'.png'})}

function synthetic(){
  const m=sample(false)
  m.asOf='2026-12-22T05:45:00Z'
  for(const symbol of us){
    if(!Object.values(stocks).includes(symbol))m.series[symbol.toLowerCase()]={...structuredClone(m.series.qqq),
      source:'Yahoo Finance · '+symbol,name:symbol,url:'https://finance.yahoo.com/quote/'+symbol+'/'}
  }
  const keys=new Set([...Object.keys(stocks),...us.map(s=>s.toLowerCase()),...common])
  for(const key of keys){
    const item=m.series[key],yieldSeries=item.unit==='%'
    const dates=m.series.qqq.points.filter(([date])=>date<'2026-12-16').map(([day])=>day)
      .concat(['2026-12-16','2026-12-17','2026-12-18','2026-12-21'])
    const scale=key==='mu'?1:key==='soxx'?0.5:key==='qqq'?0.3:0.2
    item.points=dates.map((day,i)=>[day,yieldSeries?4.5+i/100:100+i*scale])
    if(currencies.includes(key))item.points.push(['2026-12-22',106])
    item.asOf=yieldSeries?'2026-12-21':currencies.includes(key)?'2026-12-22T05:29:00Z':'2026-12-21T21:00:01Z'
    item.retrievedAt='2026-12-22T05:30:00Z'
  }
  return m
}

function session(day,previousDay){
  const tradeDate='2026-12-'+day
  const t=Date.parse(tradeDate+'T01:00Z')
  const at=n=>new Date(t+60000*n).toISOString()
  const length=Math.min(1440,Math.floor((now-t)/60000)-16)
  const bars=(from,to)=>Array.from({length:Math.max(0,Math.min(length,to)-from)},(_,i)=>{
    const v=(100+day)*100+from+i
    return {time:at(from+i),open:v/100,high:(v+10)/100,low:(v-10)/100,close:(v+5)/100,volume:1200+i}
  })
  return {version:1,symbol:'MU',tradeDate,previousDate:'2026-12-'+previousDay,previousClose:120,
    nightStart:at(0),preStart:at(480),open:at(810),close:at(1200),end:at(1440),
    generatedAt:at(length+16),through:at(length),reference:null,
    sessions:{overnight:bars(0,480),pre:bars(480,810),regular:bars(810,1200),post:bars(1200,1440)}}
}

function delta(key){
  const points=new Map(observation.series[key].points)
  return observation.series[key].unit==='%'?(points.get(end)-points.get(start))*100:
    (points.get(end)/points.get(start)-1)*100
}
function signed(n){return (n>0?'+':'')+n.toFixed(2)}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const phone=width<650
    const page=await browser.newPage({viewport:{width,height:phone?844:960},isMobile:phone,hasTouch:phone,
      colorScheme:width===390?'light':'dark',reducedMotion:'reduce',serviceWorkers:'block'})
    const errors=[],unexpected=[],fixture=storeFixture()
    page.setDefaultTimeout(7000)
    await page.clock.setFixedTime(new Date(now))
    fixture.set('market',observation)
    page.on('pageerror',err=>errors.push(err.message))
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.origin+url.pathname
      if(req.method()==='GET'&&!req.postData()){
        if(path===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        const name=/^store\/(calendar|report|version|market|news)\.json$/.exec(path.slice(site.length))?.[1]
        if(path.startsWith(site)&&name)return fixture.fulfill(route,name)
        if(dailyRequest(route))return path.endsWith('/night.json')?
          route.fulfill({json:night,headers:{'access-control-allow-origin':'*'}}):route.fulfill({status:404})
        if(pairs.some(id=>req.url()===tickerUrl(id))&&req.frame().url().startsWith(site+'#home'))return route.abort()
        const headers=await req.allHeaders()
        if(!headers.cookie&&!headers.referer&&!headers.authorization){
          const send=body=>route.fulfill({headers:{'access-control-allow-origin':'*'},contentType:'text/plain; charset=utf-8',body})
          if(archives.has(req.url()))return send(archives.get(req.url()))
          const code=path.split('/').at(-1).split('.')[0]
          if(us.includes(code)&&/^\?v=\d+$/.test(url.search)){
            if(path===source+'public-iex-v1/'+code+'.json')return send(JSON.stringify(seed[code]))
            if(path===source+'public-sessions-v1/'+code+'.json')
              return code==='MU'?send(JSON.stringify(current)):route.fulfill({status:404})
            if(path===source+'public-sessions-v1/MU.previous.json')return send(JSON.stringify(previous))
          }
        }
      }
      unexpected.push(req.method()+' '+path)
      return route.abort()
    })
    const loc=s=>page.locator(s)
    const button=label=>page.getByRole('button',{name:label,exact:typeof label==='string'})
    const activate=el=>phone?el.tap():el.press('Enter')
    const paint=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    const link=loc('.stock-sector-link'),chart=loc('[data-watch-window]'),sector=loc('.sectors')
    const rows=loc('.sectorRows [data-symbol]')
    const state=()=>chart.evaluate(e=>{
      const r=e.closest('.iex-public-detail').dataset
      return {mode:r.iexMode,range:r.iexRange,session:r.activeSession,quarter:r.fullWindow,
        first:e.dataset.watchFirst,last:e.dataset.watchLast,size:e.dataset.watchCapacity,
        window:e.dataset.watchWindow,picked:e.querySelector('[data-picked=true]')?.dataset.pointTime}
    })
    const fits=async()=>{
      const spill=await page.evaluate(()=>[...document.querySelectorAll(
        'html,.stock-sector-nav,.stock-workbench-tabs,.sectors,.sectorRows article,.sectorContext,.sectorGroups button,.sectorChoices .seg'
      )].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className))
      assert.deepEqual(spill,[],'overflow '+width)
    }
    const open=async(symbol='MU')=>{
      await page.goto(site+'#market-stock?symbol='+symbol)
      await loc('#stock-directory-detail-title').filter({hasText:symbol}).waitFor()
    }
    const back=async(before,top,native=false)=>{
      if(native)await page.goBack()
      else await activate(button(/返回 MU/))
      await loc('[data-iex-symbol=MU][data-session-state=ready]').waitFor()
      await paint()
      assert.deepEqual(await state(),before)
      assert(await link.evaluate(el=>document.activeElement===el),'restored sector trigger focus')
      assert(Math.abs(top-(await link.boundingBox()).y)<2,'restored stock scroll')
      assert.equal(new URL(page.url()).hash,'#market-stock?symbol=MU')
    }
    const leave=async()=>{
      await link.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await page.evaluate(()=>scrollBy(0,24))
      await paint()
      const top=(await link.boundingBox()).y
      assert(top>=6)
      const before=await state()
      const t=Date.now()
      await activate(link)
      await sector.locator('[data-symbol=MU]').waitFor()
      assert((Date.now()-t)<30000)
      assert.deepEqual(await rows.evaluateAll(list=>list.map(e=>e.dataset.symbol)),['MU','SNDK','SOXX','QQQ'])
      assert.equal(await button('快照区间').getAttribute('aria-pressed'),'true')
      assert.equal(await button('1月').getAttribute('aria-pressed'),'true')
      assert((await loc('.sectorPeriod').innerText()).includes(start+' → '+end))
      const main=await loc('.sectorRows [data-symbol=MU]').innerText()
      for(const key of ['soxx','qqq'])assert(main.includes('较 '+key.toUpperCase()+' '+signed(delta('mu')-delta(key))+' 个百分点'),main)
      assert((await loc('.sectorRows [data-symbol=MU]').boundingBox()).y<page.viewportSize().height)
      await fits()
      console.log(width+'px · MU → '+start+'…'+end+' in '+(Date.now()-t)+' ms',before)
      return {before,top}
    }
    await open()
    await loc('.status[data-state=synced]').waitFor({state:'attached'})
    await loc('[data-iex-symbol=MU][data-active-session=all][data-session-state=ready]').waitFor()
    await activate(loc('[data-grain="1Hour"]'))
    await loc('[data-iex-mode="1Hour"][data-iex-range="1W"][data-session-state=ready]').waitFor()
    await activate(button('放大图表'))
    await activate(button('放大图表'))
    await chart.getByRole('img').press('Shift+ArrowLeft')
    await chart.getByRole('img').press('Home')
    await paint()
    assert.equal((await state()).window,'history')
    assert((await state()).picked)
    await fits()
    await page.evaluate(()=>scrollTo(0,0))
    await shot(page,'price-'+width)
    const recent=await leave()
    await shot(page,'sector-'+width)
    for(const key of common){
      const text=await loc('[data-context="'+key+'"]').innerText()
      assert(text.includes(signed(delta(key))+(currencies.includes(key)?'%':' 基点')),text)
    }
    await activate(loc('[data-return=sector-context]'))
    await loc('.compare .chartBasis').filter({hasText:start+' 至 '+end}).waitFor()
    const query=new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    assert.deepEqual(query.get('assets').split(',').sort(),[...common].sort())
    assert.equal(query.get('chartFrom'),start)
    assert.equal(query.get('chartTo'),end)
    assert.equal(query.get('through'),end)
    assert(!query.has('subject'))
    await activate(button(/返回行业对照/))
    await sector.waitFor()
    await paint()
    assert(await loc('[data-return=sector-context]').evaluate(el=>document.activeElement===el))
    await back(recent.before,recent.top)
    await activate(loc('[data-full-history]'))
    await loc('[data-full-window="2026-10"]').waitFor()
    await activate(loc('[data-full-earliest]'))
    await loc('[data-full-window="2021-10"]').waitFor()
    await activate(button('放大图表'))
    await chart.getByRole('img').press('ArrowRight')
    const archive=await leave()
    assert.equal(archive.before.quarter,'2021-10')
    await activate(button('2026-11-10 CPI'))
    await loc('.sectorPeriod').filter({hasText:'2026-11-09 → 2026-11-16'}).waitFor()
    assert(!page.url().includes('subject='))
    assert.equal(await loc('.sectorContext').count(),0,'fixed events never import current market context')
    await back(archive.before,archive.top,true)
    // A missing session packet can briefly leave the chart empty during
    // revalidation. The already selected IEX pane should still return.
    await open('SNDK')
    const fallback=loc('[data-iex-symbol=SNDK][data-session-state=offline][data-active-session=regular]')
    await fallback.waitFor()
    await activate(button('放大图表'))
    await chart.getByRole('img').press('Shift+ArrowLeft')
    await chart.getByRole('img').press('Home')
    const regular=await state()
    assert.equal(regular.window,'history')
    await activate(link)
    await loc('.sectorRows [data-symbol=SNDK][data-subject]').waitFor()
    await activate(button(/返回 SNDK/))
    await fallback.waitFor()
    await paint()
    assert.deepEqual(await state(),regular)
    for(const symbol of us){
      if(symbol==='MU'||width!==390&&!['SNDK','NVDA','MSTR','AAPL','SOXL','RAM'].includes(symbol))continue
      await open(symbol)
      await fits()
      await activate(link)
      await loc('.sectorRows [data-symbol="'+symbol+'"][data-subject]').waitFor()
      assert.equal(await loc('.sectorRows [data-symbol="QQQ"]').count(),1)
      if(!Object.values(stocks).includes(symbol)){
        assert.equal(await sector.getByRole('button',{name:/CPI/}).count(),0)
        assert.equal(await loc('.sectorRows [data-symbol=MU]').count(),0)
      }
      await fits()
    }
    await page.goto(site+'#cross/sectors?group=stock&subject=AAPL&basis=cpi26')
    await sector.getByRole('status').filter({hasText:'没有固定事件档案'}).waitFor()
    assert.equal(await rows.count(),0)
    await activate(button('快照区间'))
    await loc('.sectorRows [data-symbol=AAPL]').waitFor()
    await activate(button(/科技与算力/))
    assert(!page.url().includes('subject='))
    await loc('.sectorRows [data-symbol=NVDA]').waitFor()
    assert.equal(await loc('.sectorRows [data-symbol=AAPL]').count(),0)
    await open('000660.KS')
    assert.equal(await link.count(),0)
    await page.goto(site+'#home')
    await activate(loc('.compare [data-return=sectors]'))
    await loc('.sectorPeriod').filter({hasText:start+' → '+end}).waitFor()
    assert.equal(await button('快照区间').getAttribute('aria-pressed'),'true')
    await page.goto(site+'#cross/sectors?group=memory')
    await loc('.sectorPeriod').filter({hasText:start+' → '+end}).waitFor()
    assert.equal(await loc('.stockReturn').count(),0)
    const missing=structuredClone(observation)
    missing.series.sndk.points=missing.series.sndk.points.filter(([date])=>date!=='2026-12-10')
    fixture.set('market',missing)
    await activate(button('同步缓存'))
    await sector.getByRole('status').filter({hasText:'SNDK'}).waitFor()
    assert.equal(await rows.count(),0)
    assert.equal(await loc('.sectorContext').count(),0)
    assert.deepEqual(errors,[])
    assert.deepEqual(unexpected,[])
    console.log(width+'px OK · '+(phone?'touch':'keyboard')+' · stock, locked context, returns, CPI, symbols, gaps')
    await page.close()
  }
}finally{await browser.close()}
