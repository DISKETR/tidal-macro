// Offline synthetic level series, served through the normal publication checks.
// node --experimental-strip-types tests/atlasGrowth.browser.mjs
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {storedPublication,storeFixture} from './storeFixture.mjs'

const base='https://disketr.github.io/tidal-macro/'
const html=readFileSync('public/index.html')
const publication=storedPublication()
const stamp='2026-12-10T13:30:00Z'
const definitions={
  pce:['PCEPI','个人消费支出价格指数（季调）'],
  corepce:['PCEPILFE','核心个人消费支出价格指数（季调）'],
  gdp:['GDPC1','实际 GDP（季调年率）']
}
function level(key,points) {
  const [code,name]=definitions[key],quarter=key==='gdp'
  return {name,unit:quarter?'十亿链式2017年美元':'指数（2017=100）',
    source:'美国经济分析局 · FRED '+code,url:'https://fred.stlouisfed.org/series/'+code,
    frequency:quarter?'季度':'月度',asOf:points.at(-1)[0],retrievedAt:stamp,points,
    delay:quarter?'季初代表统计季。实际 GDP 季调年率水平，非公告日或季环比折年增速，含后续修订':
      '月初代表统计月。季调价格指数水平，非公告日或环比、同比增速，含后续修订'}
}
const complete={
  pce:level('pce',[['2025-11-01',100],['2026-10-01',102],['2026-11-01',102.345]]),
  corepce:level('corepce',[['2025-11-01',130],['2026-10-01',131],['2026-11-01',130.713]]),
  gdp:level('gdp',[['2025-07-01',20000],['2026-04-01',20500],['2026-07-01',20705.123]])
}

async function exercise(browser,width,series) {
  const mobile=width<600
  const page=await browser.newPage({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,locale:'zh-CN'})
  const fixture=storeFixture(publication)
  const market=JSON.parse(publication.raw.market)
  Object.assign(market.series,series)
  fixture.set('market',market)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/*',ws=>{errors.push('unexpected socket');ws.close()})
  await page.route('**/*',route=>{
    const u=new URL(route.request().url()),url=u.origin+u.pathname
    if(url===base)return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    const file=['version','market','news','calendar','report'].find(k=>url===base+'store/'+k+'.json')
    if(file)return fixture.fulfill(route,file)
    errors.push(u.pathname)
    return route.abort()
  })
  try {
    await page.clock.setFixedTime(new Date(Date.parse(publication.meta.built)+1000))
    await page.goto(base+'#atlas/pce')
    await page.locator('.status[data-state=synced]').first().waitFor()
    const card=page.locator('.atlasDetail > section.panel').first()
    async function select(id){
      const button=page.locator('[data-return="atlas-row:'+id+'"]')
      if(await button.getAttribute('aria-pressed')!=='true'){
        if(mobile)await button.tap()
        else await button.click()
      }
      await page.waitForURL(url=>url.hash.split('?')[0]==='#atlas/'+id)
      await card.getByRole('heading',{level:2}).first().waitFor()
      assert.equal(await button.getAttribute('aria-pressed'),'true')
    }
    async function check(key,current,prior,yearAgo){
      await select(key)
      const block=card.locator('[data-atlas-growth="'+key+'"]')
      await block.waitFor()
      assert.equal(await card.locator('[data-atlas-growth]').count(),1)
      const quarter=key==='gdp'
      assert.equal(await block.locator('.big').innerText(),current+' '+series[key].unit)
      const text=await block.innerText()
      assert(text.includes(quarter?'2026年第3季度':'2026年11月'),text)
      for(const clue of ['修订','舍入','首次','预期差'])assert(text.includes(clue),clue+' · '+text)
      for(const [which,label,reference] of [['period',quarter?'季环比折年':'环比',prior],['year','同比',yearAgo]]){
        const row=block.locator('[data-growth="'+which+'"]')
        const content=await row.innerText()
        assert(content.includes(label),content)
        if(reference){
          const [date,value,rate]=reference
          assert(content.includes(date)&&content.includes(value),content)
          assert.deepEqual(content.match(/[+-]?\d+(?:\.\d+)?%/g),[rate],content)
        }else{
          const missing=quarter?(which==='period'?'2026年第2季度':'2025年第3季度'):
            (which==='period'?'2026年10月':'2025年11月')
          assert(content.includes('缺少'+missing+'原值'),content)
          assert.match(content,/—/)
          assert.doesNotMatch(content,/%/)
        }
      }
      assert(await block.evaluate(el=>document.documentElement.scrollWidth<=innerWidth+1 &&
        [el,...el.querySelectorAll('*')].every(node=>!node.clientWidth || node.scrollWidth<=node.clientWidth+1)),width+' '+key+' overflow')
    }
    if(series===complete){
      await check('pce','102.345',['2026年10月','102.000','+0.34%'],['2025年11月','100.000','+2.35%'])
      await check('corepce','130.713',['2026年10月','131.000','-0.22%'],['2025年11月','130.000','+0.55%'])
      await check('gdp','20,705.123',['2026年第2季度','20,500.000','+4.06%'],['2025年第3季度','20,000.000','+3.53%'])
      await select('cpi')
      assert.equal(await card.locator('[data-atlas-growth]').count(),0)
      await card.locator('.big').waitFor()
    }else if(series===gaps){
      await check('pce','102.345',null,['2025年11月','100.000','+2.35%'])
      await check('corepce','130.713',['2026年10月','131.000','-0.22%'],null)
      await check('gdp','20,705.123',null,null)
    }else{
      for(const key of Object.keys(series)){
        await select(key)
        await card.getByText('原始序列的来源、统计期或读数待核实，暂不展示数值和增速。',{exact:true}).waitFor()
        assert.equal(await card.locator('[data-atlas-growth],.big').count(),0,key)
      }
    }
    assert.deepEqual(errors,[])
    console.log(width,series===complete?'three levels, growth, CPI isolation':series===gaps?'exact missing periods':'source, unit and unfinished period rejection','OK')
  }finally{await page.close()}
}

// Earlier nearby points must never substitute for a missing month or quarter.
const gaps={
  pce:level('pce',[['2025-11-01',100],['2026-09-01',102],['2026-11-01',102.345]]),
  corepce:level('corepce',[['2025-10-01',130],['2026-10-01',131],['2026-11-01',130.713]]),
  gdp:level('gdp',[['2025-04-01',20000],['2026-01-01',20500],['2026-07-01',20705.123]])
}
const invalid={
  pce:{...complete.pce,source:complete.corepce.source},
  corepce:{...complete.corepce,unit:'%'},
  gdp:level('gdp',[['2025-10-01',20000],['2026-07-01',20500],['2026-10-01',20705.123]])
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try{
  for(const width of [390,1440,320]){
    for(const series of [complete,gaps,invalid])await exercise(browser,width,series)
  }
}finally{await browser.close()}
