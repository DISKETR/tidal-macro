import {showGraphTopics} from './graphTopic.mjs'
// Native Chromium controls on approved static public snapshot; never open an external source link.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {storeFixture} from './storeFixture.mjs'
import {atlas} from '../content/atlas.ts'

const root='https://disketr.github.io/tidal-macro/', q='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const html=readFileSync(process.env.TIDAL_ATLAS_HTML||'public/index.html')
const files=Object.fromEntries(['version','market','news','calendar','report'].map(k=>[k,readFileSync(join(process.env.TIDAL_NAV_STORE||'public/store',k+'.json'))]))
const fingerprint=b=>createHash('sha256').update(b).digest('hex')
const meta=JSON.parse(files.version)
const {built}=meta
// Old checkouts only have an aggregate marker. Verify it before constructing
// the named receipts required by the official Pages origin.
if (!Object.hasOwn(meta,'files')) {
  assert.equal(fingerprint(Buffer.concat(['market','news','calendar','report'].map(key=>files[key]))),meta.hash)
  files.version=storeFixture({meta,raw:files}).body('version')
}
const dvol=JSON.parse(files.market).series.dvol
const [date,value]=dvol.points.at(-1)
assert.equal(dvol.unit,'点')
assert.match(date,/^\d{4}-\d{2}-\d{2}$/)
assert(Number.isFinite(value))
const expected=value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' 点'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const result=[]
const targets=[['Google','trends','不同窗口的 100 不能直接比较。','联储释放宽松信号'],
               ['DVOL','dvol','本身不区分方向。','美国 CPI 超预期']]
try {
  for(const width of [1440,390]){
    const mobile=width===390
    const page=await browser.newPage({viewport:{width,height:mobile?844:1024},hasTouch:mobile,isMobile:mobile,locale:'zh-CN'})
    const receipt={width,rows:[],errors:[],outside:[],watchAPI:[]};result.push(receipt)
    const act=loc=>mobile?loc.tap():loc.click()
    page.on('pageerror',e=>receipt.errors.push(String(e)))
    page.on('request',r=>{
      const url=new URL(r.url())
      if(url.origin!==new URL(root).origin)receipt.outside.push(url.origin)
      if(url.pathname.includes('/api/v1/'))receipt.watchAPI.push(url.pathname)
    })
    page.on('websocket',r=>receipt.watchAPI.push(r.url()))
    try{
      await page.clock.setFixedTime(new Date(Date.parse(built)+1000))
      await page.route('**/*',r=>{
        const u=new URL(r.request().url()),pathname=u.origin+u.pathname
        if(pathname===root) return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
        const k=Object.keys(files).find(k=>pathname===root+'store/'+k+'.json')
        return k?r.fulfill({body:files[k],headers:{Date:new Date(built).toUTCString()},contentType:'application/json'}):r.abort()
      })
      await page.goto(root+'#atlas/trends'+q)
      await page.locator('.status[data-state=synced]').first().waitFor()
      const directory=page.getByRole('complementary',{name:'指标库'})
      const filter=directory.getByRole('textbox',{name:'筛选指标'})
      let previous
      for(const [keyword,id,critical,scenario] of targets){
        const m=atlas.find(entry=>entry.id===id)
        await filter.fill(keyword)
        await act(directory.getByRole('button',{name:new RegExp(m.name)}))
        const metric=page.getByRole('region',{name:m.name,exact:true})
        const card=metric.locator(':scope > section.panel')
        await card.getByRole('heading',{name:m.name,exact:true}).waitFor()
        assert.equal(new URL(page.url()).hash,'#atlas/'+id+q)
        let details=card.locator('details.atlasReading'), summary=details.locator('summary')
        assert.equal(await summary.innerText(),'本指标的解读边界')
        assert.equal(await details.evaluate(el=>el.open),false,'switching cards must not inherit old disclosure state')
        assert(await summary.evaluate(el=>el.getBoundingClientRect().height>=44&&el.tabIndex===0))
        assert.equal(await details.getByText(critical,{exact:false}).isVisible(),false)
        await act(summary)
        assert.equal(await details.evaluate(el=>el.open),true)
        for(const value of [m.exception,m.verify,m.invalid]){
          const row=details.getByText(value,{exact:true})
          await row.waitFor();assert(await row.isVisible())
          assert((await row.innerText()).trim()===value)
        }
        if(previous)for(const value of [previous.exception,previous.verify,previous.invalid])
          assert.equal(await card.getByText(value,{exact:true}).count(),0)
        if(id==='trends'){
          assert((await card.getByText('当前未接入该项数值，点击来源查看原始披露。',{exact:true}).count())>0)
          assert.equal(await card.locator('.big').count(),0)
        }else assert.equal(await card.locator('.big').innerText(),expected,date)
        const source=card.getByRole('link',{name:new RegExp(m.source)}).first()
        assert.equal(await source.getAttribute('href'),m.url)
        assert.equal(await card.getByRole('link',{name:/案例来源/}).getAttribute('href'),m.exampleUrl)
        const teaching=metric.getByRole('region',{name:'独立教学情境'})
        const scope='下面是可独立切换的教学情境，不代表当前指标的走势或结论。'
        assert.equal(await teaching.getByText(scope,{exact:true}).count(),1)
        assert.equal(await teaching.getAttribute('aria-describedby'),'atlas-teaching-scope')
        const before=await card.innerText(),oldScenario=await teaching.innerText()
        // DVOL starts with its own eligible teaching path; switch away
        // twice without moving or rewriting the independently opened card.
        if(id==='dvol'){
          assert.match(oldScenario,/大事件临近/)
          await showGraphTopics(teaching,act)
          await act(teaching.getByRole('button',{name:'联储释放宽松信号',exact:true}))
          assert.notEqual(await teaching.innerText(),oldScenario)
          assert.equal(await card.innerText(),before)
        }
        await showGraphTopics(teaching,act)
        await act(teaching.getByRole('button',{name:scenario,exact:true}))
        const newScenario=await teaching.innerText()
        assert.notEqual(oldScenario,newScenario)
        if(id==='dvol'){
          assert.match(newScenario,/美国通胀高于预期/)
          assert.doesNotMatch(newScenario,/保护需求增加/)
        }
        assert.equal(await card.innerText(),before)
        assert(!newScenario.includes(m.exception))
        assert.equal(new URL(page.url()).hash,'#atlas/'+id+q)
        if(!mobile&&id==='dvol'){
          // Use the real summary focus reached through a click, then the
          // native Space/Enter activation rather than changing .open in JS.
          await act(summary);assert.equal(await details.evaluate(el=>el.open),false)
          assert(await summary.evaluate(el=>el===document.activeElement))
          await page.keyboard.press('Space');assert.equal(await details.evaluate(el=>el.open),true)
        }
        receipt.rows.push({id,source:m.url,critical,threeRows:true,switchedScenario:scenario,scopeGuard:true})
        previous=m
      }
      await filter.fill('Google')
      await act(directory.getByRole('button',{name:/Google 搜索趋势/}))
      const reopened=page.getByRole('region',{name:'Google 搜索趋势',exact:true}).locator('details.atlasReading')
      await reopened.waitFor()
      assert.equal(await reopened.evaluate(el=>el.open),false)
      assert.equal(await reopened.getByText(/本身不区分方向/).count(),0)
      assert.deepEqual(receipt.errors,[]);assert.deepEqual(receipt.outside,[]);assert.deepEqual(receipt.watchAPI,[])
      console.log(JSON.stringify({width,passed:true,dvol:{date,expected},states:receipt.rows.map(x=>x.id),outside:0,privateRequests:0}))
    }catch(e){receipt.error=e.stack;throw e}
    finally{await page.close()}
  }
}finally {
  await browser.close()
  if(process.env.TIDAL_ATLAS_PROOF)writeFileSync(process.env.TIDAL_ATLAS_PROOF,JSON.stringify({html:fingerprint(html),
    fixture:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,fingerprint(v)])),result},null,2)+'\n')
}
