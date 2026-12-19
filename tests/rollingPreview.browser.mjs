// Exercise the actual private server, socket, SQLite, verified history and UI.
// Only the provider is replaced. Never reuse an installed endpoint or account.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {chromium} from 'playwright'
import {mkdirSync} from 'node:fs'

const child=spawn('python3',['-B','tests/rolling_preview.py'],{
  env:{PATH:process.env.PATH,PYTHONPATH:'.',PYTHONUTF8:'1'},stdio:['ignore','pipe','inherit']
})
const lines=createInterface({input:child.stdout})
const errors=[],printed=[]
let browser
try{
  const [line]=await Promise.race([
    once(lines,'line',{signal:AbortSignal.timeout(20000)}),
    once(child,'exit').then(()=>{throw Error('Replay failed to start')})
  ])
  const pageURL=line.match(/http:\/\/127\.0\.0\.1:\d+\/tidal-macro\/#stock\?symbol=NVDA/)?.[0]
  assert(pageURL,line)
  const origin=new URL(pageURL).origin
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
  await Promise.all([1440,390].map(async width=>{
    const p=await browser.newPage({viewport:{width,height:width===390?844:960},hasTouch:width===390,isMobile:width===390})
    p.setDefaultTimeout(18000)
    const frames=[]
    let reads=0
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    p.on('websocket',ws=>{
      assert.equal(ws.url(),origin.replace('http:','ws:')+'/ws/v1/quotes')
      ws.on('framereceived',frame=>frames.push(JSON.parse(frame.payload)))
    })
    p.on('response',r=>{if(r.url().endsWith('/NVDA/bars?range=1D')&&r.status()===200)reads++})
    const wire=p.waitForResponse(r=>r.url().endsWith('/NVDA/bars?range=1D'))
    await p.goto(pageURL)
    const history=await (await wire).json()
    assert(history.regularCalendar.sessions.length===1 && history.regularBarEvidence.verifiedTimes.length>=190)
    const chart=p.locator('[data-watch-window]')
    const chartData=()=>chart.evaluate(e=>({...e.dataset}))
    await chart.waitFor()
    await p.locator('.watch-market-forming').waitFor()
    for(let i=0;i<100&&frames.filter(m=>m.type==='trade').length<2;i++)await p.waitForTimeout(100)
    await p.getByRole('button',{name:'切换为K线',exact:true}).click()
    await p.mouse.move(1,1)
    const initial=await chartData()
    assert.equal(initial.watchWindow,'latest')
    const volumes=chart.locator('[data-market-volume]')
    await p.waitForFunction(last=>document.querySelector('[data-watch-last]')?.dataset.watchLast>last,initial.watchLast)
    await p.waitForFunction(t=>Array.from(document.querySelectorAll('[data-market-volume]')).some(e=>e.dataset.bucketTime===t),initial.watchLast)
    assert.equal(await volumes.evaluateAll(rows=>new Set(rows.map(e=>e.dataset.bucketTime)).size===rows.length),true)
    assert(frames.some(m=>m.type==='bar'&&m.bar.time===initial.watchLast))
    assert(frames.filter(m=>m.type==='trade').length>=2)
    const newer=await chartData()
    assert(newer.watchFirst>initial.watchFirst&&newer.watchLast>initial.watchLast)
    await p.waitForFunction(()=>Array.from(document.querySelectorAll('[data-market-candle]')).at(-1)?.dataset.bucketTime===
      document.querySelector('[data-watch-last]')?.dataset.watchLast)
    if(process.env.ROLLING_PROOF){
      mkdirSync(process.env.ROLLING_PROOF,{recursive:true})
      await p.screenshot({path:process.env.ROLLING_PROOF+'/replay-'+width+'.png'})
    }
    const svg=chart.locator('svg[role=img]')
    await svg.focus()
    await p.keyboard.press('Shift+ArrowLeft')
    await p.locator('[data-watch-window=history]').waitFor()
    const paused=await chartData()
    const oldCount=frames.filter(m=>m.type==='bar').length
    await p.waitForFunction(t=>document.querySelector('.watch-market-observation')?.innerText!==t,
      await p.locator('.watch-market-observation').innerText())
    for(let i=0;i<100&&frames.filter(m=>m.type==='bar').length===oldCount;i++)await p.waitForTimeout(100)
    assert(frames.filter(m=>m.type==='bar').length>oldCount)
    assert.equal((await chartData()).watchLast,paused.watchLast)
    assert.equal((await chartData()).watchFirst,paused.watchFirst)
    await p.getByRole('button',{name:'回到最新',exact:true}).click()
    assert((await chartData()).watchLast>newer.watchLast)
    for(const [label,interval] of [['15分','15Min'],['1小时','1Hour'],['4小时','4Hour'],['分时','intraday']]){
      await p.locator('.watch-period').getByRole('button',{name:label,exact:true}).click()
      assert.equal((await chartData()).watchInterval,interval)
    }
    const before=reads
    await p.context().setOffline(true)
    await p.getByText('连接已暂停',{exact:true}).waitFor()
    const restored=p.waitForResponse(r=>r.url().endsWith('/NVDA/bars?range=1D')&&r.status()===200)
    await p.context().setOffline(false)
    await restored
    assert(reads>before)
    await p.locator('.watch-market-forming').waitFor()
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    printed.push({width,history:history.bars.length,minuteFrames:frames.filter(m=>m.type==='bar').length,reads})
    await p.close()
  }))
  assert.deepEqual(errors,[])
  console.log('PASS synthetic private REST + WebSocket + SQLite + browser',printed)
}finally{
  if(browser)await browser.close()
  lines.close()
  if(child.exitCode===null)child.kill('SIGTERM')
}
