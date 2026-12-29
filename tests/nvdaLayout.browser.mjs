// Offline layout checks, using temporary records and a copy of the public quote seed.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {chooseRegular} from './sessionRequest.mjs'

const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const site='https://disketr.github.io/tidal-macro/'
const seed=JSON.parse(readFileSync('content/stock-iex-start.json')).NVDA
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
console.log(browser.version(),createHash('sha256').update(html).digest('hex'))

function checkChart() {
  const luminance=rgb=>rgb.match(/\d+/g).slice(0,3).map(v=>v/255)
    .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
  const text=[...document.querySelectorAll('.stock-quote .watch-change, .stock-stamp span, .watch-market-legends span')]
    .filter(e=>e.offsetWidth).map(e=>{
      const style=getComputedStyle(e)
      let p=e
      while(p && getComputedStyle(p).backgroundColor==='rgba(0, 0, 0, 0)')p=p.parentElement
      return [e.className||e.parentElement.className,parseFloat(style.fontSize),
        (luminance(getComputedStyle(p).backgroundColor)+.05)/(luminance(style.color)+.05)]
    })
  const buttons=[...document.querySelectorAll('.desk-strip button')].filter(e=>e.offsetWidth)
    .map(e=>e.getBoundingClientRect())
  return {
    text,tools:buttons.length,overflow:document.documentElement.scrollWidth-innerWidth,
    undersize:buttons.filter(b=>b.width<32 || b.height<44).length,
    overlap:buttons.some((b,i)=>i && b.left<buttons[i-1].right-.1 && b.top<buttons[i-1].bottom-.1)
  }
}

async function check(width,height){
  const touch=width<=768,store=storeFixture(publication)
  const p=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch,
    locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  const act=el=>touch?el.tap():el.press('Enter')
  const btn=name=>p.getByRole('button',{name,exact:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(7000)
  const data=structuredClone(seed)
  await p.routeWebSocket('**/*',socket=>socket.close())
  await p.route('**/*',route=>{
    const url=route.request().url().split('?')[0]
    if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
    const key=url.startsWith(site+'store/') && url.match(/\/(market|calendar|report|news|version)\.json$/)?.[1]
    if(key)return store.fulfill(route,key)
    if(url==='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-iex-v1/NVDA.json')
      return route.fulfill({json:data,headers:{'Access-Control-Allow-Origin':'*'}})
    return route.abort()
  })
  const now=Date.parse(publication.meta.built)+1000
  await p.clock.setFixedTime(now)
  await p.goto(site+'#asset/tracking')
  async function firstScreen(selector) {
    const el=p.locator(selector).first()
    await el.waitFor()
    const box=await el.boundingBox()
    assert(box.y>=0 && box.y+box.height<=height,selector+' '+JSON.stringify(box))
  }
  await firstScreen('.trackingEmpty h2')
  await firstScreen('.trackingFilters')
  assert.equal(await p.locator('.nvdaToggle').getAttribute('aria-expanded'),'false')
  assert.equal(await p.locator('.nvdaMarket').isVisible(),false)
  await act(btn('记录判断'))
  const form=p.locator('dialog.trackingEditor[open]')
  for(const label of ['观察目标','判断','比较基准','事前证据','失效条件'])
    await form.getByRole('textbox',{name:label,exact:true}).fill('临时测试'+label)
  const due=new Date(now+8*3600000+60000).toISOString().slice(0,16)
  await form.locator('input[type=datetime-local]').fill(due)
  await act(btn('保存判断'))
  await form.waitFor({state:'hidden'})
  await p.clock.setFixedTime(now+120000)
  await p.reload()
  await firstScreen('.trackingFilters')
  await firstScreen('.trackingRow [data-status=due]')
  await firstScreen('.trackingRow strong')
  await firstScreen('.trackingRow small')
  assert((await p.locator('.trackingRow small').innerText()).includes(due.replace('T',' ')))
  await act(btn('英伟达研究台'))
  await act(btn('返回研究跟踪'))
  await p.locator('.nvdaEntry .trackingLink:focus').waitFor()
  assert.equal(await p.locator('.nvdaToggle').getAttribute('aria-expanded'),'false')

  const date=new Date(Date.parse(seed.generatedAt)+86400000)
  while([0,6].includes(date.getUTCDay()))date.setUTCDate(date.getUTCDate()+1)
  date.setUTCHours(16,0,0,0)
  await p.clock.setFixedTime(date)
  for(const [tone,change] of [['up',1],['down',-1],['flat',0],['missing',null]]){
    data.quote=change===null?null:{...seed.quote,previousClose:seed.quote.price-change,change,
      changePercent:100*change/(seed.quote.price-change)}
    if(tone==='up')await p.goto(site+'#market-stock?symbol=NVDA')
    else await p.reload()
    await p.locator('[data-iex-state=synced]').waitFor()
    const quote=p.locator('.quote-last')
    if(change===null)assert.equal(await quote.innerText(),'—')
    else await p.locator('.stock-quote .watch-change.'+tone).waitFor()
    await chooseRegular(p,touch)
    const chart=p.locator('[data-watch-window]')
    await chart.waitFor()
    const windowRange=()=>chart.evaluate(e=>[e.dataset.watchFirst,e.dataset.watchLast,e.dataset.watchWindow])
    const before=await windowRange()
    for(const mode of ['展开图表','退出展开']){
      for(const n of [1,4]){
        const hour=btn(n+'小时')
        assert.equal(await hour.innerText(),n+(width<360?'h':'小时'))
        assert.equal(await hour.getAttribute('data-grain'),n+'Hour')
      }
      const audit=await p.evaluate(checkChart)
      assert(audit.tools>=10 && !audit.undersize && !audit.overlap && !audit.overflow,JSON.stringify(audit))
      assert(audit.text.some(([key])=>key==='watch-market-legends'))
      for (const row of audit.text)assert(row[1]>=12 && row[2]>=4.5,JSON.stringify(row))
      await act(btn(mode))
    }
    assert.deepEqual(await windowRange(),before)
    console.log(width,tone,'quote, contrast, controls, chart window passed')
  }
  assert.deepEqual(errors,[])
  await p.close()
}

try{
  for(const [w,h] of [[390,844],[320,640],[768,1024],[1440,900]])await check(w,h)
}finally{await browser.close()}
