// Offline: node tests/nvdaJournal.browser.mjs [--webkit]
// Optional INDEX_HTML, STORE_DIR, NVDA_CSV (matching the snapshot clock), SCREENSHOT_DIR.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'
import {newYork} from '../ui/freshness.js'

const site='https://example.test/tidal-macro/'
const endpoint='https://disketr.github.io/nvda/data/daily.csv'
const desk=site+'#asset/nvda-research'
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const store=storeFixture(publication)
const now=Date.parse(publication.meta.built)+1000
const {date,minutes}=newYork(now)
const sessions=tradingCalendar.dates.filter(d=>d<date || (d===date && minutes>=(tradingCalendar.short.includes(d)?780:960)))
const csv=process.env.NVDA_CSV ? readFileSync(process.env.NVDA_CSV,'utf8') :
  ['date,open,high,low,close,volume,sox,ixic,event,source',...sessions.slice(-251).map((d,i)=>{
    const c=(130+20*Math.sin(i/9)+3*Math.sin(i*2)).toFixed(2)
    return [d,c,'160.00','100.00',c,100000+i,'6000.00','21000.00','',''].join(',')
  })].join('\n')
const rows=csv.trim().split(/\r?\n/).slice(1).map(line=>line.split(','))
const last=rows.at(-1)[0],previous=rows.at(-2)[0]
const sha=b=>createHash('sha256').update(b).digest('hex')
const engine=process.argv.includes('--webkit')?webkit:chromium
const output=process.env.SCREENSHOT_DIR
if(output) mkdirSync(output,{recursive:true})
console.log(engine.name(),sha(html),publication.meta.hash,sha(csv),last,sessions.at(-1))
const browser=await engine.launch({executablePath:engine===chromium?process.env.CHROMIUM_PATH:process.env.WEBKIT_PATH})
try {
  for(const width of [1440,390]){
    const mobile=width===390
    const page=await browser.newPage({viewport:{width,height:mobile?844:900},hasTouch:mobile,isMobile:mobile,
      locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    page.setDefaultTimeout(12000)
    const errors=[]
    let payload=csv,offline=false
    const syntheticMarker='PM146Private',leaks=[]
    page.on('request',r=>{if((r.url()+r.postData()).includes(syntheticMarker)) leaks.push('request')})
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(now)
    await page.context().routeWebSocket('**/*',s=>s.close())
    await page.context().route('**/*',route=>{
      const url=route.request().url()
      if(url===endpoint){
        return route.fulfill({status:offline?503:200,body:offline?'':payload,contentType:'text/csv',
          headers:{'Access-Control-Allow-Origin':'*'}})
      }
      const path=url.split(/[?#]/)[0]
      if(path===site) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const key=path.startsWith(site+'store/') && path.match(/\/store\/(market|calendar|report|news|version)\.json$/)?.[1]
      return key?store.fulfill(route,key):route.abort()
    })
    const root=page.locator('.nvResearch')
    const pick=root.getByLabel('研究日期',{exact:true})
    const chart=root.locator('.nvdaChart')
    const slider=chart.getByRole('slider')
    const button=(name,scope=root)=>scope.getByRole('button',{name,exact:true})
    const act=el=>mobile?el.tap():el.click()
    const journal=root.locator('.nvJournal'),cards=journal.locator('.njRecord')
    const shot=async(name,el=journal)=>{
      await el.evaluate(e=>scrollTo({top:scrollY+e.getBoundingClientRect().top-76,behavior:'instant'}))
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      if(output) await page.screenshot({path:join(output,width+'-'+name+'.png')})
    }
    const download=async(all=false)=>{
      // Keep automated bursts below Chromium’s ten-downloads-per-second limit.
      await new Promise(resolve=>setTimeout(resolve,150))
      const pending=page.waitForEvent('download')
      await act(button(all?'导出全部分组':'导出列表'))
      const file=await pending
      const raw=readFileSync(await file.path(),'utf8').trim()
      assert(!raw.includes(syntheticMarker))
      const [header,...lines]=raw.split(/\r?\n/).map(line=>line.slice(1,-1).split('","'))
      return lines.map(line=>{
        assert.equal(line.length,header.length)
        return Object.fromEntries(header.map((key,i)=>[key,line[i]]))
      })
    }
    const dates=list=>list.map(r=>r.研判日)
    const summary=()=>journal.locator('.njSummary').innerText()
    const tracking=site+'#asset/tracking'
    await page.goto(tracking)
    await page.locator('.status[data-state=synced]').first().waitFor({state:'attached'})
    const launch=button('英伟达研究台',page)
    const source=page.locator('.nvdaPanel select[aria-label="美股交易日"]')
    await act(page.locator('.nvdaToggle'))
    await source.selectOption(previous)
    await page.evaluate(()=>scrollTo({top:48,behavior:'instant'}))
    await launch.focus()
    const y=await page.evaluate(()=>scrollY)
    assert(y>0)
    await act(launch)
    await slider.waitFor()
    assert.equal(await pick.inputValue(),previous)
    await act(button('每日研判'))
    const edit=button('记录我的判断')
    const dialog=page.locator('form').filter({hasText:'保存判断'})
    const field=name=>dialog.getByRole('textbox',{name,exact:true})
    await act(edit)
    assert((await field('事前证据').inputValue()).includes(previous))
    await field('判断').fill(syntheticMarker+'Cancel')
    await act(button('取消',dialog))
    await act(edit)
    assert.equal(await field('判断').inputValue(),'')
    await field('判断').fill(syntheticMarker+'Save')
    await field('失效条件').fill('收盘低于前低')
    await dialog.locator('input[type=datetime-local]').fill(new Date(now+86400000*7).toISOString().slice(0,16))
    await act(button('保存判断',dialog))
    await dialog.waitFor({state:'hidden'})
    await root.getByText(/已保存到本机/).waitFor()
    assert(!await page.evaluate(s=>(location.href+JSON.stringify(history.state)).includes(s),syntheticMarker))
    await act(button('查看逐日验证'))
    await cards.first().waitFor()
    assert((await journal.innerText()).includes(previous))
    await shot('daily')
    const common=await download()
    assert(common.length>await cards.count())
    assert.deepEqual(dates(common),[...new Set(dates(common))].sort().reverse())
    for(const r of common){
      assert.equal(r.验证截止日,previous)
      for(const n of [1,3,5]){
        const end=r['T+'+n+' 日期']
        assert(end>r.研判日 && end<=previous)
        assert(r['T+'+n+' 首次收盘失效日']<=end)
        const at=rows.findIndex(v=>v[0]===r.研判日)
        assert.equal(rows[at+n][0],end)
        assert(Math.abs((rows[at+n][4]/rows[at][4]-1)*100-Number(r['T+'+n+' NVDA涨跌(%)']))<1e-7)
      }
    }
    const size=await cards.count()
    await act(button('下一页'))
    assert.equal(await cards.first().getAttribute('data-date'),common[size].研判日)
    assert.deepEqual(await download(),common)
    await act(button('上一页'))
    await act(cards.first().locator('summary'))
    assert.match(await cards.first().innerText(),/确认条件/)
    await shot('record',cards.first())
    await act(button('各自到期'))
    for(const n of [1,3,5]){
      await act(button('T+'+n))
      const list=await download()
      assert(list.length>=common.length)
      assert(list.every(r=>r.统计口径==='各自到期' && r.所选周期==='T+'+n && r.所选周期日期<=previous))
    }
    await act(button('同批起点'))
    for(const side of ['偏空','偏多']){
      await act(button(side))
      assert.deepEqual(dates(await download()),dates(common.filter(r=>r.方向===side)))
    }
    await act(button('全部'))
    await act(button('市场环境'))
    const groups=journal.locator('button[aria-label*="同向率"]')
    await shot('market',journal.locator('.nrEnv'))
    await act(groups.last())
    const label=await groups.last().getAttribute('aria-label')
    const subset=common.filter(r=>label.startsWith(r.研判日市场环境+' '+r.方向))
    assert(subset.length)
    assert.deepEqual(dates(await download()),dates(subset))
    const all=await download(true)
    assert.deepEqual(dates(all),dates(common))
    assert(all.every(r=>Number(r.分组样本数)>0))
    console.log(width,previous,common.length,label,'group rows',subset.length)
    const filter=journal.getByLabel('筛选结果',{exact:true})
    const verify=async(list,market)=>{
      const before=await summary()
      const checks=[
        ['期间收盘失效',r=>r['T+5 首次收盘失效日']],
        ['失效后期末同向',r=>r['T+5 首次收盘失效日'] && r['T+5 方向验证']==='同向'],
        ['未失效且同向',r=>!r['T+5 首次收盘失效日'] && r['T+5 方向验证']==='同向']
      ]
      if(!market) checks.push(
        ['T+1 同向，T+5 反向',r=>r['T+1 方向验证']==='同向' && r['T+5 方向验证']==='反向'],
        ['T+1 反向，T+5 同向',r=>r['T+1 方向验证']==='反向' && r['T+5 方向验证']==='同向'])
      for(const [name,test] of checks){
        await filter.selectOption({label:name})
        const expected=list.filter(test)
        assert.equal(await summary(),before)
        const scope=await journal.locator('.njScope [role=status]').innerText()
        assert(scope.includes(name) && scope.includes(expected.length+'/'+list.length+' 条'),scope)
        if(!market) assert(scope.includes('方向不限'),scope)
        assert.match(await journal.locator('#nj-export-scope').innerText(),/筛选结果.*全部分页/)
        if(expected.length){
          const actual=await download()
          assert.deepEqual(dates(actual),dates(expected))
          assert(actual.every(r=>r.筛选结果===name && r.筛选周期==='T+5'))
          assert.equal(await cards.first().getAttribute('data-date'),expected[0].研判日)
        }else{
          assert.equal(await cards.count(),0)
          assert(await button('导出列表').isDisabled())
        }
        console.log(width,market?'market':'daily',name,expected.length)
      }
      if(market) assert.deepEqual(await download(true),all)
    }
    await verify(subset,true)
    await act(button('T+1'))
    const intact=subset.filter(r=>!r['T+1 首次收盘失效日'] && r['T+1 方向验证']==='同向')
    if(intact.length){
      const selected=await download()
      assert.deepEqual(dates(selected),dates(intact))
      assert(selected.every(r=>r.筛选周期==='T+1' && r.所选周期==='T+1'))
    }else assert(await button('导出列表').isDisabled())
    await act(button('逐日记录'))
    assert.equal(await filter.inputValue(),'all')
    await act(button('T+1'))
    await verify(common,false)
    await filter.selectOption({label:'期间收盘失效'})
    const cross=await download()
    assert(cross.every(r=>r.所选周期==='T+1' && r.筛选周期==='T+5'))
    assert.match(await journal.locator('.njRecords h2').innerText(),/T\+1/)
    assert.match(await journal.locator('.njScope [role=status]').innerText(),/T\+5 期间收盘失效/)
    await shot('filter',journal.locator('.njRecords'))
    await filter.selectOption({label:'全部'})
    await act(button('回看研判日',cards.first()))
    assert.equal(await pick.inputValue(),common[0].研判日)
    await edit.waitFor()
    await act(button('返回研究跟踪',page))
    await page.waitForURL(tracking)
    await page.waitForFunction(el=>el===document.activeElement,await launch.elementHandle())
    assert.equal(await source.inputValue(),previous)
    assert(Math.abs(await page.evaluate(()=>scrollY)-y)<=2)
    await act(page.locator('.trackingRow > button'))
    assert.equal(await page.locator('.trackingRow').count(),1)
    await page.getByText(syntheticMarker+'Save',{exact:true}).first().waitFor()
    assert(!(await page.locator('body').innerText()).includes(syntheticMarker+'Cancel'))
    await page.goto(site+'#market-stock?symbol=NVDA')
    const stock=button('深度研究',page)
    await stock.scrollIntoViewIfNeeded()
    const origin=page.url(),pos=await page.evaluate(()=>scrollY)
    await act(stock)
    await slider.waitFor()
    const tab=button('逐日验证')
    if(mobile) await tab.tap()
    else await tab.press('Enter')
    await cards.first().waitFor()
    if(last===sessions.at(-1) && await pick.inputValue()===last && mobile){
      // The default validation page must keep the filter and the first return visible.
      for(const [w,h] of [[320,640],[390,844]]){
        await page.setViewportSize({width:w,height:h})
        const target=w===320?filter:cards.first().locator('.njOutcomes b').first()
        const box=await target.boundingBox()
        assert(box.y>=0 && box.y+box.height<=h,'journal '+w+' '+JSON.stringify(box))
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      }
    }
    await act(button('返回NVDA 个股详情',page))
    await page.waitForURL(origin)
    await page.waitForFunction(el=>el===document.activeElement,await stock.elementHandle())
    assert(Math.abs(await page.evaluate(()=>scrollY)-pos)<=2)
    offline=true
    await page.goto('about:blank')
    await page.goto(desk)
    const retry=root.getByRole('button',{name:/重试|重新加载/})
    await retry.waitFor()
    await act(tab)
    await journal.getByText(/缺少可验证的日线/).waitFor()
    assert(await button('导出列表').isDisabled())
    offline=false
    payload=csv.trim().split(/\r?\n/).slice(0,-1).join('\n')
    await act(retry)
    await cards.first().waitFor()
    assert((await journal.locator('.njWarning').innerText()).includes(previous))
    await shot('gap')
    assert.deepEqual(errors,[])
    assert.deepEqual(leaks,[])
    console.log(width,'both origins, privacy, retry and gap passed')
    await page.close()
  }
} finally {await browser.close()}
