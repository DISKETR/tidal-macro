// Desktop and touch regression for the public board, white chart and research pages.
// By default use an in-memory BOATS sample. TIDAL_STOCK_VISUAL_DIR can instead
// point to a public overnight snapshot with store files, daily.csv and
// public-{iex,sessions}-v1-*.json. Set STOCK_VISUAL_TIME to the snapshot clock.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {sample} from './stockDesktopFixture.mjs'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const site='https://disketr.github.io/tidal-macro/'
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const snapshot=process.env.TIDAL_STOCK_VISUAL_DIR
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const publication=publicationAt(snapshot || 'public/store')
const now=Date.parse(process.env.STOCK_VISUAL_TIME || (snapshot?'2026-12-29T08:27:04Z':'2026-12-21T05:16:30Z'))

const fixtures=snapshot?null:sample()
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
console.log(browser.version(),createHash('sha256').update(html).digest('hex'),new Date(now).toISOString())

// A solid ancestor is not the time axis background. Sample the rendered
// session tint under each label with only its glyphs made transparent.
async function contrast(page,selector){
  const labels=page.locator(selector)
  await labels.first().waitFor()
  const boxes=await labels.evaluateAll(items=>items.map(e=>{
    const {x,y,width,height}=e.getBoundingClientRect(),css=getComputedStyle(e)
    return {x:x+scrollX,y:y+scrollY,width,height,ink:css.color,size:parseFloat(css.fontSize)}
  }))
  const style=await page.addStyleTag({content:selector+'{-webkit-text-fill-color:transparent!important}'})
  const image=await page.screenshot({fullPage:true,animations:'disabled',scale:'css'})
  await style.evaluate(node=>node.remove())
  const ratios=await page.evaluate(async({boxes,png})=>{
    const bitmap=new Image()
    bitmap.src='data:image/png;base64,'+png
    await bitmap.decode()
    const canvas=document.createElement('canvas')
    canvas.width=bitmap.width
    canvas.height=bitmap.height
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(bitmap,0,0)
    const luminance=rgb=>rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
      .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
    return boxes.map(({x,y,width,height,ink,size})=>{
      const pixels=ctx.getImageData(x,y,width,height).data
      const counts=new Map()
      for(let i=0;i<pixels.length;i+=4){
        const rgb=pixels.slice(i,i+3).join(',')
        counts.set(rgb,(counts.get(rgb)||0)+1)
      }
      const bg=[...counts].sort((a,b)=>b[1]-a[1])[0][0]
      const fgLum=luminance(ink.match(/\d+/g).slice(0,3).map(Number))
      const bgLum=luminance(bg.split(',').map(Number))
      return {ink,bg,size,ratio:(Math.max(fgLum,bgLum)+.05)/(Math.min(fgLum,bgLum)+.05)}
    })
  },{boxes,png:image.toString('base64')})
  for(const result of ratios)assert(result.size>=12 && result.ratio>=4.5,selector+' '+JSON.stringify(result))
  return ratios
}

async function check(width,height){
  const touch=width<=768,store=storeFixture(publication)
  const page=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch,serviceWorkers:'block',
    reducedMotion:'reduce',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
  page.setDefaultTimeout(15000)
  await page.clock.setFixedTime(now)
  await page.routeWebSocket('**/*',s=>s.close())
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const url=route.request().url().split(/[?#]/)[0]
    const data=(body,contentType='application/json')=>route.fulfill({body,contentType,headers:{'Access-Control-Allow-Origin':'*'}})
    if(url===site)return data(html,'text/html; charset=utf-8')
    const key=url.startsWith(site+'store/')&&url.match(/\/(market|report|calendar|news|version)\.json$/)?.[1]
    if(key)return store.fulfill(route,key)
    if(snapshot&&url==='https://disketr.github.io/nvda/data/daily.csv')return data(readFileSync(join(snapshot,'daily.csv')),'text/csv')
    if(url.startsWith(repo)){
      const name=url.slice(repo.length).replace('/','-').replace(/\.json$/,'')
      if(snapshot&&/^public-(iex|sessions|history)-v1-(daily|night|directory|directory-v2|NVDA)$/.test(name))
        return data(readFileSync(join(snapshot,name+'.json')))
      if(Object.hasOwn(fixtures||{},name))return data(JSON.stringify(fixtures[name]))
    }
    return route.abort()
  })
  const act=async selector=>touch?page.locator(selector).tap():page.locator(selector).press('Enter')
  const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
  await page.goto(site+'#stocks')
  const stamp='[data-stock-code="NVDA"] .mb-session-time'
  await page.locator(stamp).waitFor()
  const results={}
  if(width>=1280){
    results.grid=await page.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect()
      const title=rect('.top h1'),filters=rect('.mb-filters'),stats=rect('.mb-overview')
      const theme=rect('.mb-theme'),search=rect('#global-search'),board=rect('.market-board')
      const stale=document.querySelector('.mb-stale')?.getBoundingClientRect()
      const row=rect('.mb-item'),last=rect('.mb-item .mb-last'),id=rect('.mb-item .mb-id')
      return {width:board.width,title:title.left,filters:filters.left,stats:stats.left,theme:board.right-theme.right,
        searchGap:theme.left-search.right,staleAligned:!stale||stale.top<stats.bottom&&stale.bottom>stats.top,
        priceSpan:last.right-id.left,rowHeight:row.height}
    })
    const grid=results.grid
    assert(Math.abs(grid.title-grid.filters)<1&&Math.abs(grid.title-grid.stats)<1)
    assert(Math.abs(grid.theme-(grid.filters-(await page.locator('.market-board').boundingBox()).x))<1)
    assert(grid.width<=1760&&grid.searchGap>=0&&grid.staleAligned)
    assert(grid.rowHeight>=44&&grid.priceSpan<500)
    assert.equal(await page.locator('.mb-head .mb-trend').innerText(),'常规时段走势 · 首末采样')
  }
  for(const mode of ['dark','light']){
    if(mode==='light')await act('.mb-theme')
    const activeBoard=page.locator('.market-board[data-active-board][data-board-theme="'+mode+'"]')
    await activeBoard.waitFor()
    const [time]=await contrast(page,stamp)
    const [warning]=await contrast(page,'.mb-warning')
    assert.notEqual(time.ink,warning.ink)
    assert(await page.locator(stamp).evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    results[mode]=[time.ratio,warning.ratio]
    await fits()
    await act('[data-stock-code="NVDA"] .stock-dir-open')
    await page.locator('.stock-stamp[data-quote-source="BOATS"]').waitFor()
    await page.locator('[data-market-volume]').first().waitFor({state:'attached'})
    assert.equal(await page.locator('.stock-workbench.stock-paper').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)')
    await act('[aria-label="返回股市目录"]')
    await activeBoard.waitFor()
    await page.locator(stamp).waitFor()
  }
  await act('[data-stock-code="NVDA"] .stock-dir-open')
  await page.locator('.stock-stamp[data-quote-source="BOATS"]').waitFor()
  await page.locator('[data-market-volume]').first().waitFor({state:'attached'})
  if(width>=1280)results.title=(await contrast(page,'header.top h1'))[0].ratio
  for(const state of ['normal','wide']){
    const ticks=await contrast(page,'.watch-market-axis-date')
    results[state]=ticks.map(t=>t.ratio)
    const buttons=await page.locator('.desk-strip button:visible').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().height))
    assert(buttons.length>=10 && buttons.every(h=>h>=44),JSON.stringify(buttons))
    await fits()
    await act(state==='normal'?'[aria-label="展开图表"]':'[aria-label="退出展开"]')
  }
  await page.goto(site+'#asset/tracking')
  const primary=page.locator('.trackingBar .trackingPrimary')
  await primary.waitFor()
  const palette=await primary.evaluate(e=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).color,e.offsetHeight])
  assert.equal(palette[0],'rgb(252, 213, 53)')
  assert.equal(palette[1],'rgb(32, 38, 48)')
  assert(palette[2]>=44)
  await act('.nvdaEntry .trackingLink')
  await page.locator('.nrBlock h2 strong').first().waitFor()
  const active=await page.locator('.nvResearch nav [aria-pressed=true]').evaluate(el=>getComputedStyle(el).color)
  assert.equal(active,palette[0])
  assert(await page.locator('.nrBlock h2 strong').evaluateAll((els,active)=>els.every(e=>getComputedStyle(e).color!==active),active))
  await fits()
  assert.deepEqual(errors,[])
  console.log(width,JSON.stringify(results))
  await page.close()
}
try{
  for(const [w,h] of [[320,640],[390,844],[768,1024],[1280,720],[1366,768],[1440,900],[1920,1080],[2560,1440]])await check(w,h)
} finally {await browser.close()}
