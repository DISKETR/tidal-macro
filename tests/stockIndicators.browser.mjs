import {sessionRequest} from './sessionRequest.mjs'
import {dailyRequest} from './dailyRequest.mjs'
// Exercise the release HTML with local IEX snapshots. Calculate expected
// points independently of the implementation bundled in the page.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=readFileSync(process.env.TIDAL_INDICATORS_HTML||new URL('../public/index.html',import.meta.url),'utf8')
const seed=JSON.parse(read('content/stock-iex-start.json'))
const site='https://disketr.github.io/tidal-macro/'
const feed='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-iex-v1/'
const historyURL='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-history-v1/NVDA.json'
const symbols=['AAPL','NVDA']
const groups=['MA','EMA','BOLL','VWAP','SMA']
// Offline NVDA monthly closes, July 2020 through November 2026. Keep the
// unadjusted price jumps responsible for QA-064. Other OHLCV fields are synthetic.
const nyHour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit'})
const months=[
  423.99,534.93,541.38,501.93,536.37,522.43,
  519,548.68,534.11,600.15,650,800.38,195.05,223.77,207.15,255.7,327.41,294.1,
  245,243.62,272.75,185.55,186.38,151.74,181.69,150.98,121.49,134.96,169.28,146.15,
  195.42,232.215,277.825,277.44,378.615,422.89,467.4,493.63,434.99,407.8,467.71,495.23,
  615.15,791.02,902.84,864.135,1095.14,123.43,117.06,119.46,121.5,132.81,138.28,134.2,
  120.035,124.995,108.525,108.79,134.89,157.98,178.06,174.215,186.54,202.49,176.95,186.52,
  191.13,177.205,174.41,199.54,211.155,199.93,200.74,220.86,228.29,204.76,152.39
].map((close,i)=>{
  const at=Date.UTC(2020,6+i,1,5),time=new Date(at-Number(nyHour.format(at))*3600000).toISOString()
  return {time,open:close,high:close+1,low:close-1,close,volume:100+i}
})
const asOf='2026-12-19T10:53:21.682959Z'
const monthly={version:1,symbol:'NVDA',generatedAt:'2026-12-19T10:54:00.000000Z',
  windows:{'1W':null,'1Y':null,'5Y':null,ALL:{symbol:'NVDA',range:'ALL',source:'alpaca',feed:'iex',
    adjustment:'raw',timeframe:'1Month',sessionFilter:'provider_bar',requestedStart:'2016-01-01T05:00:00.000000Z',
    requestedEnd:asOf,fetchedThrough:asOf,asOf,tradingDate:null,coverageStatus:'provider',refreshError:null,
    isCached:false,isPartial:false,historyIntegrityPending:false,historyIntegrityAt:null,historyAffectedTradingDates:[],
    historyPendingTradingDates:[],sparse:false,postCloseReconciled:false,bars:months}}}
function indicators(bars,study,periods){
  const lines={}
  const average=xs=>xs.reduce((v,b)=>v+b.close,0)/xs.length
  function add(name,i,value){
    const series=lines[name]??=new Map()
    series.set(Date.parse(bars[i].time),value)
  }
  for(const n of study==='BOLL'?[20]:study==='VWAP'?[14]:periods){
    let ema
    for(let i=n-1;i<bars.length;i++){
      const sample=bars.slice(i-n+1,i+1),mid=average(sample)
      if(study==='BOLL'){
        const width=2*Math.sqrt(sample.reduce((s,b)=>s+(b.close-mid)**2,0)/n)
        add('BOLL(20,2)',i,mid)
        add('UP',i,mid+width)
        add('DN',i,mid-width)
      }else if(study==='VWAP'){
        const volume=sample.reduce((s,b)=>s+b.volume,0)
        const weighted=sample.reduce((s,b)=>s+(b.high+b.low+b.close)*b.volume,0)
        if(volume)add('VWAP估算(14)',i,weighted/(3*volume))
      }else{
        ema=ema===undefined?mid:(2*bars[i].close+(n-1)*ema)/(n+1)
        add(study+'('+n+')',i,study==='EMA'?ema:mid)
      }
    }
  }
  return lines
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,blocked=[],errors=[],requests=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN'})
    await ctx.route('**/*',async route=>{
      if(await sessionRequest(route,['NVDA', 'AAPL'],['NVDA']))return route.abort('failed')
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname
      const name=u.pathname.split('/').at(-1),symbol=name.replace(/\.json$/,'')
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        if(((symbols.includes(symbol)&&url===feed+name)||url===historyURL)&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected feed headers')
          requests.push(url===historyURL?'NVDA-monthly':symbol)
          return route.fulfill({contentType:'text/plain; charset=utf-8',
            headers:{'access-control-allow-origin':'*'},body:JSON.stringify(url===historyURL?monthly:seed[symbol])})
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const page=await ctx.newPage()
    page.setDefaultTimeout(5000)
    page.on('pageerror',e=>errors.push(e.message))
    const panel=page.locator('.iex-public-detail'),chart=panel.locator('.watch-market-chart')
    const svg=chart.getByRole('img'),study=id=>panel.locator('button[data-study="'+id+'"]')
    const grain=id=>panel.locator('button[data-grain="'+id+'"]')
    const action=name=>panel.getByRole('button',{name,exact:true})
    const settings=panel.locator('button[data-study-settings]')
    const modal=panel.locator('dialog.study-dialog')
    const inputs=modal.locator('input[type=number]')
    const apply=modal.getByRole('button',{name:/应用/})
    const paint=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    let symbol,checked=0
    const negativeSamples=[]
    async function press(el){
      await el.evaluate(node=>node.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
      if(mobile)await el.tap()
      else{await el.click();await page.mouse.move(0,0)}
      await paint()
    }
    async function fits(){
      const layout=await panel.evaluate(el=>{
        const outside=[]
        for(const item of document.querySelectorAll('[data-study-readout],dialog[open],dialog[open] input[type=number],.study-types button')){
          const rect=item.getBoundingClientRect()
          const small=item.matches('.study-types button')&&(rect.width<44||rect.height<44)
          if(rect.width>0&&(small||rect.left<-1||rect.right>innerWidth+1))outside.push(item.outerHTML.slice(0,100))
        }
        return {outside,overflow:Math.max(document.documentElement.scrollWidth-innerWidth,el.scrollWidth-el.clientWidth)}
      })
      assert(layout.overflow<=1&&!layout.outside.length,JSON.stringify({width,layout}))
    }
    async function ready(code){
      await page.locator('[data-iex-symbol="'+code+'"][data-iex-state="synced"]').waitFor()
      await chart.waitFor()
      assert.equal(await panel.getAttribute('data-iex-bars'),'390')
      symbol=code
      await fits()
    }
    async function pressed(id){
      for(const key of groups)assert.equal(await study(key).getAttribute('aria-pressed'),String(key===id),key)
    }
    async function select(id){
      if(await study(id).getAttribute('aria-pressed')!=='true')await press(study(id))
      await pressed(id)
      await fits()
    }
    async function readout(lines,at){
      const values=await chart.locator('span[data-study-readout]').evaluateAll(nodes=>
        nodes.map(n=>[n.dataset.studyReadout,n.innerText]))
      assert.deepEqual(values.map(v=>v[0]).sort(),Object.keys(lines).sort())
      for(const [label,text] of values){
        const expected=lines[label].get(at),value=text.replace(label,'').replaceAll(',','').match(/-?\d+(?:\.\d+)?/g)?.at(-1)
        if(expected===undefined)assert.equal(value,undefined,text)
        else assert(Math.abs(Number(value)-expected)<.006,JSON.stringify({label,text,expected}))
      }
    }
    async function verify(id,periods=[7,25,99],bars=seed[symbol].history.bars){
      const lines=indicators(bars,id,periods)
      const {candles,paths,priceBottom}=await chart.evaluate(el=>{
        const candles=[...el.querySelectorAll('g[data-market-candle]')].map(g=>{
          const wick=g.querySelector('line')
          return {t:Date.parse(g.dataset.bucketTime),x:+wick.getAttribute('x1'),
            high:+wick.getAttribute('y1'),low:+wick.getAttribute('y2')}
        })
        const paths=[...el.querySelectorAll('g[data-study-line]')].map(g=>{
          const path=g.querySelector('path')
          return {label:g.dataset.studyLine,d:path?.getAttribute('d'),stroke:path&&getComputedStyle(path).stroke}
        })
        // The final two horizontal rules delimit the gap above volume.
        const levels=[...el.querySelectorAll('line.watch-market-grid:not(.watch-market-volume-guide)')]
          .filter(n=>n.y1.baseVal.value===n.y2.baseVal.value&&n.x2.baseVal.value>n.x1.baseVal.value)
          .map(n=>n.y1.baseVal.value).sort((a,b)=>a-b)
        return {candles,paths,priceBottom:levels.at(-2)}
      })
      assert(candles.length>0)
      assert(priceBottom>0,'Missing price pane divider')
      let negative=0
      assert.deepEqual(paths.map(p=>p.label).sort(),Object.keys(lines).sort())
      // Recover the actual price scale from visible candle wicks. This also
      // catches correctly labelled lines drawn with another layer's values.
      const prices=new Map(bars.map(b=>[Date.parse(b.time),b]))
      const top=candles.reduce((a,b)=>a.high<b.high?a:b),bottom=candles.reduce((a,b)=>a.low>b.low?a:b)
      const max=prices.get(top.t).high,min=prices.get(bottom.t).low
      const y=price=>bottom.low+(price-min)*(top.high-bottom.low)/(max-min)
      for(const {label,d,stroke} of paths){
        assert(d&&stroke&&stroke!=='none'&&!/NaN|Infinity/.test(d),label+' invisible curve')
        const coords=[...d.matchAll(/[ML](-?[\d.]+)[ ,]+(-?[\d.]+)/g)]
        const visible=candles.filter(c=>lines[label].has(c.t))
        assert.equal(coords.length,visible.length,label+' visible samples')
        for(const [i,c] of visible.entries()){
          const px=Number(coords[i][1]),py=Number(coords[i][2])
          const value=lines[label].get(c.t)
          if(label==='DN'&&value<0)negative++
          assert(py>=0&&py<=priceBottom,
            JSON.stringify({width,symbol,label,time:new Date(c.t).toISOString(),value,py,priceBottom}))
          assert(Math.abs(px-c.x)<.02&&Math.abs(py-y(lines[label].get(c.t)))<.05,
            JSON.stringify({width,symbol,label,i,px,py,expectedX:c.x,expectedY:y(lines[label].get(c.t))}))
          checked++
        }
      }
      if(bars===months){
        assert(negative>0,'QA-064 needs visible negative BOLL samples')
        negativeSamples.push(negative)
      }
      await readout(lines,candles.at(-1).t)
      return lines
    }
    async function openSettings(count=3){
      await press(settings)
      await modal.waitFor()
      assert.equal(await inputs.count(),count)
      await fits()
      return inputs.evaluateAll(list=>list.map(el=>Number(el.value)))
    }
    const fixed=[5,10,20]
    const emaNote='按已加载的连续行情起算，补入更早数据后可能重算。'
    const lineToggle=n=>modal.getByRole('button',{name:'SMA '+n,exact:true})
    async function checkToggle(button,pressed){
      // Keep touch's sticky hover, or place the mouse on the same control.
      if(!mobile)await button.hover()
      const style=await button.evaluate(el=>{
        const line=getComputedStyle(el,'::after'),rect=el.getBoundingClientRect()
        let paper
        for(let node=el;node;node=node.parentElement){
          paper=getComputedStyle(node).backgroundColor
          if(paper!=='rgba(0, 0, 0, 0)')break
        }
        return {paper,ink:getComputedStyle(el).color,pressed:el.getAttribute('aria-pressed'),
          underline:line.content!=='none'&&parseFloat(line.height)>0,width:rect.width,height:rect.height}
      })
      const luminance=color=>color.match(/\d+/g).slice(0,3).reduce((sum,channel,i)=>{
        const c=Number(channel)/255
        return sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
      },0)
      assert((luminance(style.paper)+.05)/(luminance(style.ink)+.05)>=4.5,JSON.stringify({width,style}))
      assert.equal(style.pressed,String(pressed))
      assert.equal(style.underline,pressed)
      assert(style.width>=44&&style.height>=44,JSON.stringify(style))
    }
    async function checkSma(visible){
      await pressed('SMA')
      for(const n of fixed)assert.equal(await panel.locator('button[data-ma="'+n+'"]').getAttribute('aria-pressed'),
        String(visible.includes(n)))
      assert.deepEqual(await chart.locator('[data-market-sma]').evaluateAll(els=>els.map(el=>+el.dataset.marketSma)),visible)
      assert.deepEqual(await chart.locator('.watch-market-legends [data-average]').evaluateAll(els=>els.map(el=>+el.dataset.average)),visible)
      assert.equal(await chart.locator('[data-study-line],[data-study-readout]').count(),0)
    }
    async function openSma(visible){
      await openSettings(0)
      assert.match(await modal.getByRole('heading').innerText(),/^SMA/)
      assert(!(await modal.innerText()).includes(emaNote))
      for(const n of fixed){
        const toggle=lineToggle(n),box=await toggle.boundingBox()
        assert(box&&box.width>=44&&box.height>=44&&box.x>=0&&box.x+box.width<=width)
        assert.equal(await toggle.getAttribute('aria-pressed'),String(visible.includes(n)))
      }
    }
    async function fixedSettings(){
      // Applying unchanged must preserve both the indicator and hidden lines.
      await press(settings)
      await press(apply)
      await checkSma(fixed)
      const toolbar=panel.locator('button[data-ma="10"]')
      await press(toolbar)
      await checkToggle(toolbar,false)
      await openSma([5,20])
      await press(apply)
      await checkSma([5,20])
      await openSma([5,20])
      if(!mobile){
        await page.keyboard.press('Tab')
        assert(await modal.evaluate(el=>el.contains(document.activeElement)&&
          document.activeElement.matches(':focus-visible')&&parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2))
      }
      await press(lineToggle(10))
      await checkToggle(lineToggle(10),true)
      await press(lineToggle(10))
      await checkToggle(lineToggle(10),false)
      await press(lineToggle(5))
      await checkSma([5,20])
      await press(modal.getByRole('button',{name:'取消'}))
      await checkSma([5,20])
      await openSma([5,20])
      await press(lineToggle(5))
      await press(lineToggle(20))
      await press(apply)
      await checkSma([])
      const restore=modal.getByRole('button',{name:'恢复默认'})
      await openSma([])
      await press(restore)
      await page.keyboard.press('Escape')
      await modal.waitFor({state:'hidden'})
      await checkSma([])
      await openSma([])
      await press(restore)
      await press(apply)
      await checkSma(fixed)
    }
    try{
      await page.goto(site+'#market-stock?symbol=AAPL')
      await ready('AAPL')
      await press(grain('intraday'))
      await press(action('全图'))
      assert.equal(await chart.locator('[data-market-candle]').count(),390)
      for(const id of groups)await study(id).waitFor()
      await pressed('MA')
      for(const id of ['MA','EMA','BOLL','VWAP']){
        await select(id)
        const defaults=id==='BOLL'?[20]:id==='VWAP'?[14]:[7,25,99]
        assert.deepEqual(await openSettings(defaults.length),defaults)
        assert.equal((await modal.innerText()).includes(emaNote),id==='EMA')
        await press(apply)
        await pressed(id)
        const lines=await verify(id)
        await svg.press('Home')
        await paint()
        await fits()
        await readout(lines,Date.parse(seed.AAPL.history.bars[0].time))
        await svg.press('End')
        await svg.press('ArrowLeft')
        await paint()
        await readout(lines,Date.parse(seed.AAPL.history.bars.at(-2).time))
        await svg.press('Escape')
        await press(study(id))
        await pressed(null)
        assert.equal(await chart.locator('[data-study-line],[data-study-readout]').count(),0)
      }
      await select('SMA')
      for(const n of [5,10,20]){
        const toggle=panel.locator('button[data-ma="'+n+'"]'),line=chart.locator('[data-market-sma="'+n+'"]')
        assert.equal(await line.count(),1)
        await press(toggle)
        await checkToggle(toggle,false)
        assert.equal(await line.count(),0)
        await press(toggle)
        await checkToggle(toggle,true)
        assert.equal(await line.count(),1)
      }
      await press(study('SMA'))
      await pressed(null)
      assert.equal(await chart.locator('[data-market-sma]').count(),0)
      await select('SMA')
      assert.equal(await chart.locator('[data-market-sma]').count(),3)
      await fixedSettings()
      await select('MA')
      assert.deepEqual(await openSettings(),[7,25,99])
      for(const value of ['','1','251','7.5','25','26']){
        await inputs.first().fill(value)
        assert(await apply.isDisabled(),'Invalid MA period '+value)
      }
      await inputs.first().fill('0')
      if(await apply.isEnabled())await press(apply)
      assert(await modal.isVisible(),'Invalid periods must not be applied')
      await press(modal.getByRole('button',{name:/取消/}))
      await modal.waitFor({state:'hidden'})
      await verify('MA')
      assert.deepEqual(await openSettings(),[7,25,99])
      const custom=[3,6,12]
      for(const [i,n] of custom.entries())await inputs.nth(i).fill(String(n))
      await press(apply)
      await modal.waitFor({state:'hidden'})
      await verify('MA',custom)
      await select('SMA')
      await openSma(fixed)
      await press(lineToggle(10))
      await press(apply)
      await checkSma([5,20])
      await select('MA')
      await verify('MA',custom)
      await press(action('局部'))
      await verify('MA',custom)
      await press(page.getByRole('button',{name:'选择股票',exact:true}))
      const search=page.getByRole('searchbox',{name:'搜索股票'})
      await search.fill('NVDA')
      await search.press('Enter')
      await ready('NVDA')
      await pressed('MA')
      await verify('MA',custom)
      await select('SMA')
      await checkSma([5,20])
      await select('MA')
      // The file is valid but has no 1W bars. Offer the verified day without
      // treating the entire file as offline or discarding its monthly series.
      assert.deepEqual(requests,symbols)
      await Promise.all([
        page.waitForResponse(res=>res.url().startsWith(historyURL+'?')&&res.ok()),
        press(grain('4Hour'))
      ])
      await page.locator('[data-iex-mode="4Hour"][data-iex-range="1W"][data-history-state="ready"] .iex-gap').waitFor()
      assert.equal(await chart.count(),0)
      assert.equal(await action('查看单日4小时').isVisible(),true)
      await press(panel.locator('[data-lookback="1D"]'))
      assert.equal(await panel.locator('[data-lookback="1D"]').getAttribute('aria-pressed'),'true')
      assert.equal(await panel.locator('[data-lookback="1W"]').getAttribute('aria-pressed'),'false')
      assert.equal(await chart.locator('[data-market-candle]').count(),2)
      for(const id of ['MA','EMA','BOLL','VWAP']){
        await select(id)
        assert.equal(await chart.locator('[data-study-line]').count(),0,id+' cannot use a short tail')
        assert.equal(await chart.locator('[data-market-candle]').count(),2)
        const legends=await chart.locator('[data-study-readout]').allInnerTexts()
        assert.equal(legends.length,id==='VWAP'?1:3)
        assert(legends.every(text=>text.trim().endsWith('—')),JSON.stringify(legends))
      }
      await press(grain('intraday'))
      await verify('VWAP')
      if(!await grain('1Month').isVisible())await press(panel.locator('[data-more-periods]'))
      await press(grain('1Month'))
      await page.locator('[data-iex-symbol="NVDA"][data-history-state="ready"][data-iex-mode="1Month"][data-iex-range="ALL"]').waitFor()
      await select('BOLL')
      await press(action('全图'))
      assert.equal(await chart.locator('[data-market-candle]').count(),months.length)
      await verify('BOLL',[],months)
      await press(action('局部'))
      assert(await chart.locator('[data-market-candle]').count()<months.length)
      await verify('BOLL',[],months)
      await fits()
      assert.deepEqual(requests,[...symbols,'NVDA-monthly'])
      assert.deepEqual(errors,[])
      assert.deepEqual(blocked,[])
      console.log(JSON.stringify({width,checked,requests,custom,groups,fixedSettings:true,shortTail:true,negativeSamples}))
    }catch(error){
      console.error({width,symbol,requests,errors,blocked,checked,
        labels:await chart.locator('[data-study-readout]').allInnerTexts(),toolbar:await panel.locator('[data-study]').allInnerTexts()})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}
